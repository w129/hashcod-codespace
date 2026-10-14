import { sql, json, fail, mac, rate, openTicket } from './core.ts';

export async function founderAdmin(owner: string, body: any) {
  const auth = await openTicket(body.adminTicket);
  const config = (await sql`select revision from hashcod_shared.tokenization_config where id=1`)[0];
  if (auth.kind !== 'tokenization-admin' || auth.period !== owner || auth.revision !== config?.revision)
    fail(403, 'Se requiere acceso administrativo.');
}
export async function founderOffer() {
  const rows = await sql`select o.is_open,(select count(*)::integer from hashcod_shared.founder_grants) as used,(select count(*)::integer from hashcod_shared.subscription_codes where founder_new and consumed_at is null and expires_at>now()) as pending from hashcod_shared.founder_offer o where id=1`;
  if (!rows[0]) fail(503, 'La oferta no está disponible.');
  const used = Number(rows[0].used);
  return {open:rows[0].is_open,total:50,used,remaining:50-used,available:rows[0].is_open && used+Number(rows[0].pending)<50,founderMonthlyUsd:10,normalMonthlyUsd:20};
}
export function founderSource(value: unknown) {
  if (value === undefined || value === '') return 'directo';
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(value)) fail(400, 'Origen de campaña incorrecto.');
  return value;
}
export async function founder(action: string, owner: string, body: any) {
  await rate('founder|'+owner, 30);
  if (action==='status') {
    const offer=await founderOffer();
    const grant=(await sql`select g.lost_at,s.founder,s.canceled_at,s.expires_at>now() as active from hashcod_shared.founder_grants g left join hashcod_shared.subscriptions s using(period_id) where g.period_id=${owner}`)[0];
    const requestedFounder=grant?!!(!grant.lost_at && grant.founder && !grant.canceled_at && grant.active):offer.available;
    return json({ok:true,offer,requestedFounder});
  }
  if (action==='register') {
    const source=founderSource(body.utm_source);
    if (body.invite !== undefined && (typeof body.invite!=='string' || !/^[a-f0-9]{64}$/.test(body.invite))) fail(400,'Invitación incorrecta.');
    await sql.begin(async tx=>{
      await tx`select pg_advisory_xact_lock(650010)`;
      let inviter: string|null=null;
      if (body.invite) {
        const invite=(await tx`select i.id,i.founder_id,i.accepted_by from hashcod_shared.founder_invites i
          join hashcod_shared.founder_grants g on g.period_id=i.founder_id
          join hashcod_shared.subscriptions s on s.period_id=g.period_id
          where i.secret_hash=${await mac('founder-invite|'+body.invite)} and g.lost_at is null and s.founder and s.canceled_at is null and s.expires_at>now() for update of i`)[0];
        if (!invite || invite.founder_id===owner || (invite.accepted_by && invite.accepted_by!==owner)) fail(403,'Invitación no disponible.');
        const prior=(await tx`select period_id from hashcod_shared.founder_grants where period_id=${owner}`)[0];
        if (prior) fail(409,'Esta referencia ya utilizó una plaza fundador.');
        await tx`update hashcod_shared.founder_invites set accepted_by=${owner} where id=${invite.id}`;
        inviter=invite.founder_id;
      }
      const grant=(await tx`select g.lost_at,s.founder,s.canceled_at,s.expires_at>now() as active from hashcod_shared.founder_grants g left join hashcod_shared.subscriptions s using(period_id) where g.period_id=${owner}`)[0];
      const used=Number((await tx`select count(*)::integer as n from hashcod_shared.founder_grants`)[0].n);
      const pending=Number((await tx`select count(*)::integer as n from hashcod_shared.subscription_codes where founder_new and consumed_at is null and expires_at>now()`)[0].n);
      const open=(await tx`select is_open from hashcod_shared.founder_offer where id=1`)[0]?.is_open;
      const requestedFounder=grant?(!grant.lost_at && grant.founder && !grant.canceled_at && grant.active):!!open && used+pending<50;
      await tx`insert into hashcod_shared.founder_registrations(period_id,utm_source,invited_by,requested_founder) values(${owner},${source},${inviter},${requestedFounder}) on conflict(period_id) do update set requested_founder=excluded.requested_founder`;
    });
    const quote=(await sql`select requested_founder from hashcod_shared.founder_registrations where period_id=${owner}`)[0];
    return json({ok:true,reference:owner,requestedFounder:quote.requested_founder,offer:await founderOffer()});
  }
  if (action==='invite') {
    const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
    await sql.begin(async tx=>{
      await tx`select pg_advisory_xact_lock(650010)`;
      const current=(await tx`select g.period_id from hashcod_shared.founder_grants g join hashcod_shared.subscriptions s using(period_id)
        where g.period_id=${owner} and g.lost_at is null and s.founder and s.canceled_at is null and s.expires_at>now()`)[0];
      if (!current) fail(403,'Solo un fundador activo puede invitar.');
      const count=Number((await tx`select count(*)::integer as n from hashcod_shared.founder_invites where founder_id=${owner}`)[0].n);
      if (count>=2) fail(409,'Ya has creado tus dos invitaciones.');
      await tx`insert into hashcod_shared.founder_invites(founder_id,secret_hash) values(${owner},${await mac('founder-invite|'+secret)})`;
    });
    return json({ok:true,invitationUrl:'https://hashcodcodespace.dev/fundador?invite='+secret});
  }
  await founderAdmin(owner,body);
  if (action==='admin') {
    const sources=await sql`select r.utm_source,count(*)::integer as registrations,count(g.period_id)::integer as founders
      from hashcod_shared.founder_registrations r left join hashcod_shared.founder_grants g using(period_id) group by r.utm_source order by r.utm_source`;
    const pending=Number((await sql`select count(*)::integer as n from hashcod_shared.subscription_codes where founder_new and consumed_at is null and expires_at>now()`)[0].n);
    return json({ok:true,offer:await founderOffer(),pending,sources:sources.map(r=>({utmSource:r.utm_source,registrations:Number(r.registrations),founders:Number(r.founders)}))});
  }
  if (action==='set_open') {
    if (typeof body.open!=='boolean') fail(400,'Estado incorrecto.');
    await sql.begin(async tx=>{await tx`select pg_advisory_xact_lock(650010)`;await tx`update hashcod_shared.founder_offer set is_open=${body.open} where id=1`;});
    return json({ok:true,offer:await founderOffer()});
  }
  if (action==='cancel') {
    if(typeof body.reference!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.reference))fail(400,'Referencia incorrecta.');
    await sql.begin(async tx=>{
      await tx`select pg_advisory_xact_lock(650010)`;
      await tx`select pg_advisory_xact_lock(hashtextextended(${body.reference},0))`;
      await tx`update hashcod_shared.founder_grants set lost_at=coalesce(lost_at,now()) where period_id=${body.reference}`;
      await tx`update hashcod_shared.subscriptions set canceled_at=now(),founder=false where period_id=${body.reference}`;
      await tx`update hashcod_shared.subscription_codes set consumed_at=now() where period_id=${body.reference} and consumed_at is null`;
    });
    return json({ok:true});
  }
  fail(400,'Acción no disponible.');
}
