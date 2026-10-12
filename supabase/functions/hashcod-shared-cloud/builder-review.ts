import { sql, json, fail, mac, rate } from './core.ts';

// Review of a site: the owner (signed-in period) comments, resolves and shares a link; whoever holds the link reads the draft and comments, nothing else.
// A link is 32 random bytes shown once; the database keeps only its keyed hash. Comments are plain text, capped per site and per link.
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, NODE = /^[a-z][a-z0-9_-]{1,31}$/, PAGE = /^p[a-z0-9]{3,12}$/, TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_COMMENTS = 400, MAX_PER_LINK = 100, MAX_LINKS = 10, TEXT = 500, NOT_FOUND = 'Enlace no válido o caducado.';
const clean = (value: unknown, max: number) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const uuid = (value: unknown, message: string) => { if (typeof value !== 'string' || !UUID.test(value)) fail(400, message); return value as string; };
const comment = (r: any) => ({ id: r.id, parent: r.parent_id, node: r.node, page: r.page, author: r.by_owner ? 'Propietario' : r.author, byOwner: !!r.by_owner, body: r.body, done: !!r.done, at: new Date(r.created_at).toISOString() });
const share = (r: any) => ({ id: r.id, label: r.label, canComment: !!r.can_comment, createdAt: new Date(r.created_at).toISOString(), expiresAt: new Date(r.expires_at).toISOString(), revoked: !!r.revoked_at, expired: new Date(r.expires_at).getTime() <= Date.now() });
const listComments = (siteId: string) => sql`select * from hashcod_shared.builder_comments where site_id = ${siteId} order by created_at asc limit 500`;

/** Where a comment goes: an element of a page (or the site), optionally as a reply (always to a top-level comment of the same site). */
async function newComment(tx: any, siteId: string, body: any, who: { author: string; byOwner: boolean; reviewId: string | null }) {
  const text = clean(body.body, TEXT); if (!text) fail(400, 'Escribe el comentario.');
  let node = typeof body.node === 'string' && NODE.test(body.node) ? body.node : '', page = typeof body.page === 'string' && PAGE.test(body.page) ? body.page : '', parent: string | null = null;
  if (body.parent != null && body.parent !== '') {
    const p = (await tx`select id, parent_id, node, page from hashcod_shared.builder_comments where id = ${uuid(body.parent, 'Comentario no válido.')} and site_id = ${siteId}`)[0]; if (!p) fail(404, 'Comentario no encontrado.');
    const top = p.parent_id ? (await tx`select id, node, page from hashcod_shared.builder_comments where id = ${p.parent_id}`)[0] : p;        // a reply to a reply stays in the same thread
    parent = top.id; node = top.node; page = top.page;
  }
  const total = Number((await tx`select count(*)::int as n from hashcod_shared.builder_comments where site_id = ${siteId}`)[0].n);
  if (total >= MAX_COMMENTS) fail(409, `Se alcanzó el límite de ${MAX_COMMENTS} comentarios en este sitio. Elimina o resuelve alguno.`);
  if (who.reviewId) { const mine = Number((await tx`select count(*)::int as n from hashcod_shared.builder_comments where review_id = ${who.reviewId}`)[0].n); if (mine >= MAX_PER_LINK) fail(409, 'Este enlace alcanzó su límite de comentarios.'); }
  return (await tx`insert into hashcod_shared.builder_comments(site_id, review_id, parent_id, node, page, author, by_owner, body)
    values (${siteId}, ${who.reviewId}, ${parent}, ${node}, ${page}, ${who.author}, ${who.byOwner}, ${text}) returning *`)[0];
}

/** Owner actions (signed-in period): comments, replies, resolving and review links of one of their own sites. */
export async function reviewOwner(action: string, owner: string, body: any) {
  const id = uuid(body.id, 'Sitio no válido.');
  const site = (await sql`select id from hashcod_shared.builder_sites where id = ${id} and owner_id = ${owner}`)[0]; if (!site) fail(404, 'Sitio no encontrado.');
  if (action === 'comments') {
    const shares = await sql`select * from hashcod_shared.builder_reviews where site_id = ${id} order by created_at desc limit 20`;
    return json({ ok: true, comments: (await listComments(id)).map(comment), shares: shares.map(share) });
  }
  if (action === 'comment') {
    const row = await sql.begin(async (tx: any) => { await tx`select pg_advisory_xact_lock(hashtextextended(${'comments|' + id}, 0))`; return newComment(tx, id, body, { author: 'Propietario', byOwner: true, reviewId: null }); });
    return json({ ok: true, comment: comment(row) });
  }
  if (action === 'comment.done') {
    const row = (await sql`update hashcod_shared.builder_comments set done = ${body.done === true} where id = ${uuid(body.cid, 'Comentario no válido.')} and site_id = ${id} returning *`)[0]; if (!row) fail(404, 'Comentario no encontrado.');
    return json({ ok: true, comment: comment(row) });
  }
  if (action === 'comment.delete') {
    const row = (await sql`delete from hashcod_shared.builder_comments where id = ${uuid(body.cid, 'Comentario no válido.')} and site_id = ${id} returning id`)[0]; if (!row) fail(404, 'Comentario no encontrado.');
    return json({ ok: true, id: row.id });
  }
  if (action === 'share.create') {
    const days = Math.min(60, Math.max(1, Math.floor(Number(body.days) || 14))), label = clean(body.label, 60), canComment = body.canComment !== false;
    const bytes = crypto.getRandomValues(new Uint8Array(32)), token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), hash = await mac('builder-review|' + token);
    const row = await sql.begin(async (tx: any) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${'shares|' + id}, 0))`;
      const active = Number((await tx`select count(*)::int as n from hashcod_shared.builder_reviews where site_id = ${id} and revoked_at is null and expires_at > now()`)[0].n);
      if (active >= MAX_LINKS) fail(409, `Hay ${MAX_LINKS} enlaces activos. Revoca alguno para crear otro.`);
      return (await tx`insert into hashcod_shared.builder_reviews(site_id, owner_id, token_hash, label, can_comment, expires_at) values (${id}, ${owner}, ${hash}, ${label}, ${canComment}, now() + make_interval(days => ${days})) returning *`)[0];
    });
    return json({ ok: true, token, share: share(row) });
  }
  if (action === 'share.revoke') {
    const row = (await sql`update hashcod_shared.builder_reviews set revoked_at = coalesce(revoked_at, now()) where id = ${uuid(body.sid, 'Enlace no válido.')} and site_id = ${id} and owner_id = ${owner} returning *`)[0]; if (!row) fail(404, 'Enlace no encontrado.');
    return json({ ok: true, share: share(row) });
  }
  return fail(400, 'Unsupported builder action.');
}

/** Public actions (no account): the link is the credential. Same answer for unknown, revoked and expired links. */
export async function reviewPublic(action: string, body: any, request: Request) {
  if (request.method !== 'POST') fail(405, 'Method not allowed.');
  await rate('review-ip|' + await mac(request.headers.get('x-forwarded-for') || 'unknown'), 120);
  if (typeof body.review !== 'string' || !TOKEN.test(body.review)) fail(404, NOT_FOUND);
  const hash = await mac('builder-review|' + body.review);
  await rate('review-t|' + hash, 240);
  const link = (await sql`select r.id, r.site_id, r.can_comment, r.expires_at, s.name, s.draft from hashcod_shared.builder_reviews r join hashcod_shared.builder_sites s on s.id = r.site_id
    where r.token_hash = ${hash} and r.revoked_at is null and r.expires_at > now()`)[0];
  if (!link) fail(404, NOT_FOUND);
  if (action === 'review.view') return json({ ok: true, name: link.name, canComment: !!link.can_comment, expiresAt: new Date(link.expires_at).toISOString(), data: link.draft, comments: (await listComments(link.site_id)).map(comment) });
  if (action === 'review.comment') {
    if (!link.can_comment) fail(403, 'Este enlace es de solo lectura.');
    const author = clean(body.author, 40); if (!author) fail(400, 'Escribe tu nombre.');
    await rate('review-c|' + hash, 20);
    const row = await sql.begin(async (tx: any) => { await tx`select pg_advisory_xact_lock(hashtextextended(${'comments|' + link.site_id}, 0))`; return newComment(tx, link.site_id, body, { author, byOwner: false, reviewId: link.id }); });
    return json({ ok: true, comment: comment(row) });
  }
  return fail(400, 'Unsupported action.');
}
