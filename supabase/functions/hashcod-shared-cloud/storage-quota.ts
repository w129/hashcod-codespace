import { sql, json, fail, mac, rate, openTicket } from './core.ts';
import { redeemRate } from './subscription.ts';
import { mint, verify } from './biscuit.ts';

// Cloud storage is metered per access identity (period id). New uploads are refused with HTTP 402 once the included space plus the
// space bought with unlock tokens is used up; downloads and deletions keep working so the user can free space. To buy more, the
// administrator confirms a payment in "Administrar pagos" and hands over a Biscuit token; redeeming it adds its bytes and moves the
// account's serial forward, so the same token never works twice and the administrator's window shows a different one afterwards.
const MIB = 1048576, GRANT_CHOICES_MIB = [10, 25, 50, 100, 250, 500, 1000], TOKEN_TTL_SECONDS = 7 * 86400;
const env = (name: string) => (globalThis as any).Deno?.env?.get(name) as string | undefined;
export const includedBytes = () => { const value = Number(env('HASHCOD_STORAGE_INCLUDED_BYTES') ?? 10 * MIB); return Number.isSafeInteger(value) && value >= 0 ? value : 10 * MIB; };
function rootKey(): string {
  const key = env('HASHCOD_BISCUIT_PRIVATE_KEY') || '';
  if (!/^[0-9a-f]{64}$/i.test(key)) fail(503, 'El desbloqueo de almacenamiento no está configurado.');
  return key;
}
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type Tx = typeof sql;
export async function storageStatus(owner: string, tx: Tx = sql, excludeId: string | null = null) {
  const account = (await tx`select extra_bytes, unlock_serial from hashcod_shared.storage_accounts where period_id = ${owner}`)[0];
  // uploads that were prepared but never completed stop counting after an hour
  const files = Number((await tx`select coalesce(sum(size), 0)::bigint as used from hashcod_shared.files
    where owner_id = ${owner} and id is distinct from ${excludeId}::text and (status = 'ready' or (status = 'pending' and created_at > now() - interval '1 hour'))`)[0].used);
  // sites of the visual builder share the same quota as Files
  const sites = Number((await tx`select coalesce(sum(size), 0)::bigint as used from hashcod_shared.builder_sites where owner_id = ${owner}`)[0].used);
  const used = files + sites;
  const included = includedBytes(), extra = Number(account?.extra_bytes ?? 0), allowed = included + extra;
  return { included, extra, allowed, used, remaining: Math.max(0, allowed - used), locked: used >= allowed, serial: Number(account?.unlock_serial ?? 1) };
}
const publicStatus = (s: Awaited<ReturnType<typeof storageStatus>>) => ({ included: s.included, extra: s.extra, allowed: s.allowed, used: s.used, remaining: s.remaining, locked: s.locked });

/** Called inside the upload-preparation transaction: serialises this owner's uploads, then refuses the one that does not fit. */
export async function assertStorageRoom(tx: Tx, owner: string, size: number, fileId: string) {
  await tx`select pg_advisory_xact_lock(hashtextextended(${'storage|' + owner}, 0))`;
  const status = await storageStatus(owner, tx, fileId);
  if (status.used + size > status.allowed) {
    throw Object.assign(new Error('Tu almacenamiento en la nube está agotado. Para seguir subiendo archivos debes pagar más almacenamiento: pide al administrador un token Biscuit de desbloqueo e introdúcelo aquí.'),
      { status: 402, code: 'storage_quota', storage: { ...publicStatus(status), requested: size } });
  }
}

/** Builder writes that make a site bigger: called inside the builder transaction, which already holds the owner's lock. */
export async function assertBuilderRoom(tx: Tx, owner: string, extraBytes: number) {
  const status = await storageStatus(owner, tx);
  if (status.used + extraBytes > status.allowed) {
    throw Object.assign(new Error('Tu almacenamiento en la nube está agotado. Para seguir guardando sitios o archivos debes pagar más almacenamiento: pide al administrador un token Biscuit de desbloqueo e introdúcelo aquí.'),
      { status: 402, code: 'storage_quota', storage: { ...publicStatus(status), requested: extraBytes } });
  }
}

async function adminOf(adminOwner: string, body: any) {
  const auth = await openTicket(body.adminTicket);
  const config = (await sql`select revision from hashcod_shared.tokenization_config where id=1`)[0];
  if (auth.kind !== 'tokenization-admin' || auth.period !== adminOwner || auth.revision !== config?.revision) fail(403, 'Se requiere acceso administrativo.');
  await rate('storage-admin|' + adminOwner, 30);
  if (typeof body.reference !== 'string' || !UUID.test(body.reference)) fail(400, 'Referencia incorrecta.');
  return body.reference as string;
}

/** Administrator: status of a customer's storage, and (issue) a Biscuit unlock token for the account's current serial. */
export async function storageAdmin(action: string, adminOwner: string, body: any) {
  if (action !== 'inspect' && action !== 'issue') fail(400, 'Unsupported storage action.');
  const target = await adminOf(adminOwner, body);
  const status = await storageStatus(target);
  if (action === 'inspect') return json({ ok: true, reference: target, ...publicStatus(status), serial: status.serial });
  const mib = Number(body.grantMiB);
  if (!GRANT_CHOICES_MIB.includes(mib)) fail(400, 'Elige una ampliación de ' + GRANT_CHOICES_MIB.join(', ') + ' MiB.');
  const clock = Number((await sql`select floor(extract(epoch from now()))::bigint as now`)[0].now), expires = clock + TOKEN_TTL_SECONDS;
  const bytes = mib * MIB, token = await mint(rootKey(), { owner: target, serial: status.serial, bytes, expires });
  await sql`insert into hashcod_shared.storage_token_issues(period_id, serial, bytes, issued_by, expires_at)
    values (${target}, ${status.serial}, ${bytes}, ${adminOwner}, to_timestamp(${expires}))`;
  return json({ ok: true, token, reference: target, serial: status.serial, grantBytes: bytes, expiresAt: expires, ...publicStatus(status) });
}

/** Customer: current numbers, or redeem a Biscuit token. */
export async function storageUser(action: string, owner: string, body: any, request: Request) {
  if (action === 'status') return json({ ok: true, reference: owner, ...publicStatus(await storageStatus(owner)) });     // the reference is the public UUID the checkout already shows
  if (action !== 'unlock') fail(400, 'Unsupported storage action.');
  if (request.method !== 'POST') fail(405, 'Method not allowed.');
  await redeemRate('storage-unlock|' + owner, 6);
  await redeemRate('storage-unlock-ip|' + await mac(request.headers.get('x-forwarded-for') || 'unknown'), 300);
  if (typeof body.biscuit !== 'string' || body.biscuit.length < 40 || body.biscuit.length > 4096) fail(400, 'Pega el token Biscuit completo.');
  let claims;
  try { claims = await verify(rootKey(), body.biscuit); } catch (error: any) { if (error?.status) throw error; fail(403, 'Token Biscuit no válido.'); }
  if (claims.owner !== owner) fail(403, 'Este token no corresponde a tu cuenta.');
  const clock = Number((await sql`select floor(extract(epoch from now()))::bigint as now`)[0].now);
  if (claims.expires <= clock) fail(403, 'El token caducó. Pide uno nuevo al administrador.');
  if (claims.bytes > 1000 * MIB) fail(403, 'Token Biscuit no válido.');
  await sql.begin(async (tx: Tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${'storage|' + owner}, 0))`;
    await tx`insert into hashcod_shared.storage_accounts(period_id) values (${owner}) on conflict (period_id) do nothing`;
    const account = (await tx`select unlock_serial from hashcod_shared.storage_accounts where period_id = ${owner} for update`)[0];
    if (Number(account.unlock_serial) !== claims.serial) fail(403, 'Este token ya se utilizó o ha sido sustituido por uno nuevo.');
    const used = await tx`insert into hashcod_shared.storage_unlocks(period_id, serial, bytes) values (${owner}, ${claims.serial}, ${claims.bytes}) on conflict do nothing returning serial`;
    if (!used[0]) fail(403, 'Este token ya se utilizó.');
    await tx`update hashcod_shared.storage_accounts set extra_bytes = extra_bytes + ${claims.bytes}, unlock_serial = ${claims.serial + 1}, updated_at = now() where period_id = ${owner}`;
  });
  return json({ ok: true, unlocked: claims.bytes, ...publicStatus(await storageStatus(owner)) });
}
