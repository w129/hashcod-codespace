import { sql, json, fail, rate } from './core.ts';
import { LIMITS, byteLength, sanitizeSite } from './builder-model.ts';
import { assertBuilderRoom } from './storage-quota.ts';
import { reviewOwner } from './builder-review.ts';

// Visual builder storage. Any active access period (free or Pro) may build; the quota decides how much. Reads, publishing a smaller site and
// deleting always work, so a blocked user can still export and clean up. Sites are only data: nothing is rendered or served from here.
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sizeOf = (draft: unknown, published: unknown, versions: unknown[]) => byteLength(draft) + (published ? byteLength(published) : 0) + versions.reduce((n: number, v: any) => n + byteLength(v), 0);
const meta = (r: any) => ({ id: r.id, name: r.name, revision: Number(r.revision), size: Number(r.size), pages: Array.isArray(r.draft?.pages) ? r.draft.pages.length : 0, updatedAt: new Date(r.updated_at).toISOString(), publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null, versions: Array.isArray(r.versions) ? r.versions.length : 0 });
const idOf = (value: unknown) => { if (typeof value !== 'string' || !UUID.test(value)) fail(400, 'Sitio no válido.'); return value as string; };
const revisionOf = (value: unknown) => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) fail(400, 'Revisión no válida.'); return n; };
const lock = (tx: any, owner: string) => tx`select pg_advisory_xact_lock(hashtextextended(${'storage|' + owner}, 0))`;

export async function builder(action: string, owner: string, body: any, request: Request) {
  if (request.method !== 'POST') fail(405, 'Method not allowed.');
  await rate('builder|' + owner, 120);
  if (/^(?:comments?(?:\.|$)|share\.)/.test(action)) return reviewOwner(action, owner, body);        // review comments and links
  if (action === 'list') {
    const rows = await sql`select id, name, revision, size, jsonb_array_length(draft->'pages') as np, updated_at, published_at, jsonb_array_length(versions) as nv from hashcod_shared.builder_sites where owner_id = ${owner} order by updated_at desc limit ${LIMITS.sites}`;
    return json({ ok: true, sites: rows.map((r: any) => ({ id: r.id, name: r.name, revision: Number(r.revision), size: Number(r.size), pages: Number(r.np), updatedAt: new Date(r.updated_at).toISOString(), publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null, versions: Number(r.nv) })) });
  }
  if (action === 'create') {
    const site = sanitizeSite(body.data), size = sizeOf(site, null, []);
    const created = await sql.begin(async (tx: any) => {
      await lock(tx, owner);
      const count = Number((await tx`select count(*)::int as n from hashcod_shared.builder_sites where owner_id = ${owner}`)[0].n);
      if (count >= LIMITS.sites) fail(409, `Puedes tener hasta ${LIMITS.sites} sitios. Borra alguno para crear otro.`);
      await assertBuilderRoom(tx, owner, size);
      return (await tx`insert into hashcod_shared.builder_sites(owner_id, name, draft, size) values (${owner}, ${site.name}, ${tx.json(site)}, ${size}) returning *`)[0];
    });
    return json({ ok: true, site: meta(created), data: created.draft });
  }
  const id = idOf(body.id);
  if (action === 'get') {
    const row = (await sql`select * from hashcod_shared.builder_sites where id = ${id} and owner_id = ${owner}`)[0]; if (!row) fail(404, 'Sitio no encontrado.');
    return json({ ok: true, site: meta(row), data: row.draft, published: row.published ? { pages: row.published.pages?.length ?? 0 } : null, versions: (row.versions ?? []).map((v: any, i: number) => ({ index: i, at: v.at, pages: v.data?.pages?.length ?? 0 })) });
  }
  if (action === 'version') {
    const row = (await sql`select versions, published from hashcod_shared.builder_sites where id = ${id} and owner_id = ${owner}`)[0]; if (!row) fail(404, 'Sitio no encontrado.');
    const index = Number(body.version); const data = body.version === 'published' ? row.published : Number.isInteger(index) ? row.versions?.[index]?.data : null;
    if (!data) fail(404, 'Versión no encontrada.'); return json({ ok: true, data });
  }
  if (action === 'delete') {
    const removed = await sql`delete from hashcod_shared.builder_sites where id = ${id} and owner_id = ${owner} returning id`; if (!removed[0]) fail(404, 'Sitio no encontrado.');
    return json({ ok: true, id });
  }
  const revision = revisionOf(body.revision);
  const result = await sql.begin(async (tx: any) => {
    await lock(tx, owner);
    const row = (await tx`select * from hashcod_shared.builder_sites where id = ${id} and owner_id = ${owner} for update`)[0]; if (!row) fail(404, 'Sitio no encontrado.');
    if (Number(row.revision) !== revision) fail(409, 'Este sitio se modificó en otra pestaña o dispositivo. Recarga para ver la última versión.');
    const old = Number(row.size);
    if (action === 'save') {
      const site = sanitizeSite(body.data), size = sizeOf(site, row.published, row.versions ?? []);
      if (size > old) await assertBuilderRoom(tx, owner, size - old);                       // growing needs room; shrinking never does
      return (await tx`update hashcod_shared.builder_sites set name = ${site.name}, draft = ${tx.json(site)}, size = ${size}, revision = revision + 1, updated_at = now() where id = ${id} returning *`)[0];
    }
    if (action === 'publish') {
      const versions = row.published ? [{ at: row.published_at, data: row.published }, ...(row.versions ?? [])].slice(0, LIMITS.versions) : (row.versions ?? []);
      const size = sizeOf(row.draft, row.draft, versions);
      if (size > old) await assertBuilderRoom(tx, owner, size - old);
      return (await tx`update hashcod_shared.builder_sites set published = draft, published_at = now(), versions = ${tx.json(versions)}, size = ${size}, revision = revision + 1, updated_at = now() where id = ${id} returning *`)[0];
    }
    if (action === 'restore') {
      const index = Number(body.version), data = body.version === 'published' ? row.published : Number.isInteger(index) ? row.versions?.[index]?.data : null;
      if (!data) fail(404, 'Versión no encontrada.');
      const site = sanitizeSite(data), size = sizeOf(site, row.published, row.versions ?? []);
      if (size > old) await assertBuilderRoom(tx, owner, size - old);
      return (await tx`update hashcod_shared.builder_sites set name = ${site.name}, draft = ${tx.json(site)}, size = ${size}, revision = revision + 1, updated_at = now() where id = ${id} returning *`)[0];
    }
    return fail(400, 'Unsupported builder action.');
  });
  return json({ ok: true, site: meta(result), ...(action === 'restore' ? { data: result.draft } : {}) });
}
