import { sql, json, fail, mac, rate, openTicket } from './core.ts';
import { founderAdmin } from './founder.ts';

export async function subscriptionStatus(owner: string) {
  const rows = await sql`select plan, founder, canceled_at, price_usd_cents, floor(extract(epoch from expires_at))::bigint as expires_at
    from hashcod_shared.subscriptions where period_id=${owner} and expires_at>now()`;
  return rows[0] ? { tier: 'pro', active:true, founder:rows[0].founder && !rows[0].canceled_at, priceUsdCents:rows[0].price_usd_cents, plan: rows[0].plan, expiresAt: Number(rows[0].expires_at), monthlyRequests: 25 }
    : { tier: 'free', active:false, founder:false, priceUsdCents:null, plan: null, expiresAt: null, monthlyRequests: 0 };
}
export async function requirePro(owner: string) {
  if ((await subscriptionStatus(owner)).tier !== 'pro') fail(403, 'Esta función requiere Hashcod Pro. Valida el código de tu pago.');
}
export async function redeemRate(key: string, limit: number) {
  const rows = await sql`insert into hashcod_shared.rate_limits(key,started,attempts) values (${key},now(),1)
    on conflict(key) do update set attempts=case when hashcod_shared.rate_limits.started<now()-interval '15 minutes' then 1 else hashcod_shared.rate_limits.attempts+1 end,
      started=case when hashcod_shared.rate_limits.started<now()-interval '15 minutes' then now() else hashcod_shared.rate_limits.started end returning attempts`;
  if (Number(rows[0].attempts)>limit) fail(429, 'Demasiados intentos. Espera 15 minutos.');
}
export async function subscription(action: string, owner: string, body: any, request: Request) {
  if (request.method !== 'POST') fail(405, 'Method not allowed.');
  if (action === 'issue') {
    await founderAdmin(owner,body);
    await rate('subscription-issue|' + owner, 10);
    const target = body.reference;
    if (typeof target !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(target)
      || !['monthly', 'yearly'].includes(body.plan)) fail(400, 'Referencia o plan incorrecto.');
    const issued = await sql.begin(async tx => {
      // Always take the offer lock before the identity lock, including normal purchases.
      await tx`select pg_advisory_xact_lock(650010)`;
      await tx`select pg_advisory_xact_lock(hashtextextended(${target}, 0))`;
      const priorSub=(await tx`select founder,canceled_at,expires_at>now() as active from hashcod_shared.subscriptions where period_id=${target}`)[0];
      const grant=(await tx`select lost_at from hashcod_shared.founder_grants where period_id=${target}`)[0];
      const continuation=!!grant && !grant.lost_at && !!priorSub?.active && priorSub.founder && !priorSub.canceled_at;
      let founderNew=false;
      const registered=(await tx`select period_id,requested_founder from hashcod_shared.founder_registrations where period_id=${target}`)[0];
      if(body.offer==='registered' && !registered)fail(400,'Primero prepara el pedido desde la página fundador.');
      const requestedFounder=body.offer==='founder'||(body.offer==='registered'&&registered?.requested_founder);
      if(requestedFounder && grant && !continuation)fail(409,'El descuento fundador se perdió. Confirma un pedido nuevo a precio normal.');
      if(requestedFounder && body.plan==='monthly' && !grant) {
        const offer=(await tx`select is_open from hashcod_shared.founder_offer where id=1`)[0];
        const used=Number((await tx`select count(*)::integer as n from hashcod_shared.founder_grants`)[0].n);
        const pending=Number((await tx`select count(*)::integer as n from hashcod_shared.subscription_codes where founder_new and consumed_at is null and expires_at>now() and period_id<>${target}`)[0].n);
        if(offer?.is_open && registered && used+pending<50) founderNew=true;
        else fail(409,'No hay una plaza fundador disponible para este pago. Confirma el precio normal con el cliente.');
      }
      const founder=continuation||founderNew;
      const price=body.plan==='monthly'?(founder?1000:2000):null;
      let code = '', digest = '';
      for (let tries = 0; tries < 10; tries++) {
        let random: number;
        do { random = crypto.getRandomValues(new Uint32Array(1))[0]; } while (random >= 4294000000);
        code = String(random % 1000000).padStart(6, '0');
        digest = await mac('subscription|' + target + '|' + code);
        const prior = await tx`select id from hashcod_shared.subscription_codes where period_id=${target} and code_hash=${digest}`;
        if (!prior[0]) break;
        digest = '';
      }
      if (!digest) fail(503, 'No se pudo emitir un código. Intenta de nuevo.');
      await tx`update hashcod_shared.subscription_codes set consumed_at=now() where period_id=${target} and consumed_at is null`;
      const rows = await tx`insert into hashcod_shared.subscription_codes(period_id,code_hash,plan,issued_by,expires_at,founder,founder_new,price_usd_cents)
        values (${target},${digest},${body.plan},${owner},now()+interval '15 minutes',${founder},${founderNew},${price})
        returning floor(extract(epoch from expires_at))::bigint as expires_at`;
      return { ...rows[0], code,founder,price };
    });
    return json({ ok: true, code: issued.code, reference: target, plan: body.plan, founder:issued.founder,priceUsdCents:issued.price, expiresAt: Number(issued.expires_at) });
  }
  if (action === 'consume_ai') {
    const usage=await sql.begin(async tx=>{
      const active=(await tx`select period_id from hashcod_shared.subscriptions where period_id=${owner} and expires_at>now() for update`)[0];
      if(!active)fail(403,'Esta función requiere Hashcod Pro.');
      const rows=await tx`insert into hashcod_shared.ai_monthly_usage(period_id,month_utc,requests)
        values(${owner},(now() at time zone 'UTC')::date-extract(day from now() at time zone 'UTC')::integer+1,1)
        on conflict(period_id,month_utc) do update set requests=hashcod_shared.ai_monthly_usage.requests+1
        where hashcod_shared.ai_monthly_usage.requests<25 returning requests`;
      if(!rows[0])fail(429,'Alcanzaste tus 25 solicitudes de IA de este mes UTC. Conecta tu clave propia o espera al mes siguiente.');
      return Number(rows[0].requests);
    });
    return json({ok:true,quota:{used:usage,limit:25}});
  }
  if (action !== 'redeem') fail(400, 'Unsupported subscription action.');
  // Persistent rolling-window limit survives reloads and code reissues.
  await redeemRate('subscription-redeem|' + owner, 6);
  await redeemRate('subscription-redeem-ip|' + await mac(request.headers.get('x-forwarded-for') || 'unknown'), 300);
  if (typeof body.code !== 'string' || !/^[0-9]{6}$/.test(body.code)) fail(400, 'Introduce el código de 6 dígitos.');
  const digest = await mac('subscription|' + owner + '|' + body.code);
  const result = await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(650010)`;
    await tx`select pg_advisory_xact_lock(hashtextextended(${owner}, 0))`;
    const codes = await tx`update hashcod_shared.subscription_codes set consumed_at=now()
      where period_id=${owner} and code_hash=${digest} and consumed_at is null and expires_at>now() returning plan,founder,founder_new,price_usd_cents`;
    if (!codes[0]) fail(403, 'Código incorrecto, caducado o ya utilizado.');
    const plan = codes[0].plan;
    const paid=codes[0];
    if(paid.founder) {
      const grant=(await tx`select lost_at from hashcod_shared.founder_grants where period_id=${owner}`)[0];
      if(paid.founder_new) {
        const used=Number((await tx`select count(*)::integer as n from hashcod_shared.founder_grants`)[0].n);
        if(grant||used>=50)fail(409,'La plaza fundador no está disponible. Contacta al asesor.');
        await tx`insert into hashcod_shared.founder_grants(period_id,slot) values(${owner},${used+1})`;
      }else{
        const active=(await tx`select period_id from hashcod_shared.subscriptions where period_id=${owner} and founder and canceled_at is null and expires_at>now()`)[0];
        if(!grant||grant.lost_at||!active)fail(409,'Tu precio fundador venció. Consulta el precio normal con el asesor.');
      }
    }
    if(!paid.founder) await tx`update hashcod_shared.founder_grants set lost_at=coalesce(lost_at,now()) where period_id=${owner}`;
    // Database time and the advisor-confirmed plan determine the paid term.
    await tx`insert into hashcod_shared.subscriptions(period_id,plan,expires_at,founder,price_usd_cents,canceled_at)
      values (${owner},${plan},now()+make_interval(months => ${plan === 'yearly' ? 12 : 1}),${paid.founder},${paid.price_usd_cents},null)
      on conflict(period_id) do update set plan=excluded.plan,founder=excluded.founder,price_usd_cents=excluded.price_usd_cents,canceled_at=null,
        expires_at=greatest(hashcod_shared.subscriptions.expires_at,now())+make_interval(months => ${plan === 'yearly' ? 12 : 1})`;
    await tx`insert into hashcod_shared.access_periods(id,days,expires_at)
      values (${owner},10,(select floor(extract(epoch from expires_at))::bigint from hashcod_shared.subscriptions where period_id=${owner}))
      on conflict(id) do update set days=10,expires_at=greatest(hashcod_shared.access_periods.expires_at,excluded.expires_at)`;
    return true;
  });
  return json({ ok: result, subscription: await subscriptionStatus(owner) });
}

