import { sql, fail, mac, equal, KEY } from './core.ts';

export async function subscriptionStatus(owner: string) {
  const rows = await sql`select plan, floor(extract(epoch from expires_at))::bigint as expires_at
    from hashcod_shared.subscriptions where period_id=${owner} and expires_at>now()`;
  return rows[0] ? { tier: 'pro', plan: rows[0].plan, expiresAt: Number(rows[0].expires_at), monthlyRequests: 25 }
    : { tier: 'free', plan: null, expiresAt: null, monthlyRequests: 0 };
}
// ---- Free month. Counted by the server from the session's first entry; HASHCOD_TRIAL_DAYS (default 30, 0 turns it off) and
// HASHCOD_TRIAL_PER_NETWORK (default 5 trials per network per 30 days) tune it. The tools it opens are Files and the shared state; paid stays paid.
const env = (name: string) => (globalThis as any).Deno?.env?.get(name) as string | undefined;
const trialDays = () => { const value = Number(env('HASHCOD_TRIAL_DAYS') ?? 30); return Number.isInteger(value) && value >= 0 && value <= 365 ? value : 30; };
const trialPerNetwork = () => { const value = Number(env('HASHCOD_TRIAL_PER_NETWORK') ?? 5); return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : 5; };
export async function trialStatus(owner: string) {
  const days = trialDays();
  if (!days) return { active: false, endsAt: null as number | null };
  const rows = await sql`select floor(extract(epoch from started_at + make_interval(days => ${days})))::bigint as ends
    from hashcod_shared.trials where period_id=${owner} and started_at + make_interval(days => ${days}) > now()`;
  return rows[0] ? { active: true, endsAt: Number(rows[0].ends) } : { active: false, endsAt: null as number | null };
}
/** Starts the session's free month (once). A network that already started too many in 30 days gets none. */
export async function startTrial(owner: string, request?: Request) {
  if (!trialDays()) return;
  if ((await sql`select 1 from hashcod_shared.trials where period_id=${owner}`)[0]) return;
  const hop = (request?.headers.get('x-forwarded-for') || request?.headers.get('cf-connecting-ip') || 'unknown').split(',')[0].trim() || 'unknown';
  const network = await mac('trial-network|' + hop);
  await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${'trial|' + network}, 0))`;
    const recent = Number((await tx`select count(*)::int as n from hashcod_shared.trial_starts where ip_hash=${network} and started_at>now()-interval '30 days'`)[0].n);
    if (recent >= trialPerNetwork()) return;
    const inserted = await tx`insert into hashcod_shared.trials(period_id) values (${owner}) on conflict do nothing returning period_id`;
    if (inserted[0]) await tx`insert into hashcod_shared.trial_starts(ip_hash) values (${network})`;
  });
}
/** Verify the platform's short-lived account grant for this action and period. */
export async function requireAccountPro(action: string, body: any): Promise<boolean> {
  const proof = body?.accountPro;
  const now = Math.floor(Date.now() / 1000);
  if (typeof body?.token !== 'string' || !Number.isSafeInteger(proof?.expires)
    || proof.expires <= now || proof.expires > now + 90
    || typeof proof.signature !== 'string' || !/^[a-f0-9]{64}$/.test(proof.signature)) return false;
  const values = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
  const keys = new Set([KEY, ...Object.values(values)].filter((key): key is string => typeof key === 'string' && key.length > 0));
  const encoder = new TextEncoder();
  const message = encoder.encode('hashcod-pro-v1|' + action + '|' + body.token + '|' + proof.expires);
  for (const secret of keys) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
    const signature = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    if (equal(signature, proof.signature)) return true;
  }
  return false;
}

export async function requireTools(owner: string, action: string, body: unknown) {
  // A live trial or an administrator's paid grant opens Files and shared state. The short-lived accountPro proof does too.
  if (await requireAccountPro(action, body) || (await trialStatus(owner)).active || (await subscriptionStatus(owner)).tier === 'pro') return;
  fail(403, 'Esta función requiere Hashcod Pro. Solicita la activación de tu cuenta al administrador.');
}

export async function requirePro(owner: string) {
  if ((await subscriptionStatus(owner)).tier !== 'pro') fail(403, 'Esta función requiere Hashcod Pro. Solicita la activación de tu cuenta al administrador.');
}
export async function redeemRate(key: string, limit: number) {
  const rows = await sql`insert into hashcod_shared.rate_limits(key,started,attempts) values (${key},now(),1)
    on conflict(key) do update set attempts=case when hashcod_shared.rate_limits.started<now()-interval '15 minutes' then 1 else hashcod_shared.rate_limits.attempts+1 end,
      started=case when hashcod_shared.rate_limits.started<now()-interval '15 minutes' then now() else hashcod_shared.rate_limits.started end returning attempts`;
  if (Number(rows[0].attempts)>limit) fail(429, 'Demasiados intentos. Espera 15 minutos.');
}
