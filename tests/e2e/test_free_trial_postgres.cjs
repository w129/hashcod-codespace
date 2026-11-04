'use strict';
// The free month, against the isolated CI PostgreSQL service (never production): it starts counting the first time a live session is seen, opens Files and the
// shared state (requireTools) but not what is paid (requirePro), expires on the server's clock, is capped per network, and can be turned off.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const postgres=require('postgres'),esbuild=require('../../center-empty-state-build/node_modules/esbuild');
if(!process.env.HASHCOD_TEST_POSTGRES_URL)throw Error('Isolated test database URL required');
const sql=postgres(process.env.HASHCOD_TEST_POSTGRES_URL,{max:Number(process.env.HASHCOD_TEST_PG_MAX||8),prepare:false});
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const mac=async value=>crypto.createHmac('sha256','fixture-only-hmac-key').update(value).digest('hex');
const core={sql,fail,mac,equal:(a,b)=>a===b,json:(v,status=200)=>Response.json(v,{status}),rate:async()=>{},openTicket:async()=>fail(403,'Admin required'),fileId:v=>v,code:v=>v};
const env={};   // what Deno.env.get answers
const modules={};
function load(name){if(modules[name])return modules[name];const module={exports:{}};const source=esbuild.transformSync(fs.readFileSync('supabase/functions/hashcod-shared-cloud/'+name,'utf8'),{loader:'ts',format:'cjs'}).code;
 vm.runInNewContext(source,{module,exports:module.exports,require:p=>p==='./core.ts'?core:load(p.replace('./','')),crypto:crypto.webcrypto,TextEncoder,TextDecoder,Uint32Array,Uint8Array,Response,Request,URL,Date,console,globalThis:{Deno:{env:{get:k=>env[k]}}},Deno:{serve:()=>{},env:{get:k=>env[k]}}});return modules[name]=module.exports;}
const req=ip=>new Request('https://fixture.invalid',{method:'POST',headers:{'x-forwarded-for':ip}});
const uuid=()=>crypto.randomUUID();

(async()=>{try{
 await sql.unsafe(`create schema hashcod_shared; do $$ begin if not exists (select from pg_roles where rolname='anon') then create role anon; end if; if not exists (select from pg_roles where rolname='authenticated') then create role authenticated; end if; end $$;
  create table hashcod_shared.rate_limits(key text primary key,started timestamptz,attempts integer);
  create table hashcod_shared.access_periods(id uuid primary key,days integer,expires_at bigint);
  create table hashcod_shared.tokenization_requests(id uuid default gen_random_uuid() primary key,period_id uuid,created_at timestamptz default now());`);
 await sql.unsafe(fs.readFileSync('supabase/migrations/20261009005822_pro_subscription_access.sql','utf8'));
 await sql.unsafe(fs.readFileSync('supabase/migrations/20261014120000_free_trial.sql','utf8'));
 const privateTables=await sql`select relname,relrowsecurity from pg_class where relname in ('trials','trial_starts')`; assert.equal(privateTables.length,2); assert(privateTables.every(r=>r.relrowsecurity),'RLS on the trial tables');
 const {trialStatus,startTrial,requireTools,requirePro}=load('subscription.ts'); const {accessPeriod}=load('period.ts');
 const token=async id=>id+'.'+await mac('period|'+id);

 // a first entry starts the month; the response says it is active and when it ends (PHP keeps that date from the browser)
 const a=uuid(); const free=await (await accessPeriod('free',{token:await token(a)},req('10.0.0.1'))).json();
 assert.equal(free.state,'active'); assert.equal(free.subscription.tier,'free'); assert.equal(free.subscription.trial.active,true);
 const left=free.subscription.trial.endsAt-free.serverNow; assert(left>29.99*86400&&left<=30*86400+5,'30 days from the first entry: '+left);
 await requireTools(a); await assert.rejects(requirePro(a),e=>e.status===403,'the free month does not open what is paid');
 // seeing the session again does not restart the count
 const started=(await sql`select started_at from hashcod_shared.trials where period_id=${a}`)[0].started_at;
 await accessPeriod('status',{token:await token(a)},req('10.0.0.1')); await startTrial(a,req('10.0.0.1'));
 assert.equal(String((await sql`select started_at from hashcod_shared.trials where period_id=${a}`)[0].started_at),String(started),'the start is kept');
 // a status request for a session that already existed (before this feature) starts its month
 const old=uuid(); await sql`insert into hashcod_shared.access_periods(id,days,expires_at) values (${old},10,floor(extract(epoch from now()))::bigint+86400)`;
 assert.equal((await (await accessPeriod('status',{token:await token(old)},req('10.0.0.2'))).json()).subscription.trial.active,true);
 // an expired technical session does not start one
 const dead=uuid(); await sql`insert into hashcod_shared.access_periods(id,days,expires_at) values (${dead},10,floor(extract(epoch from now()))::bigint-5)`;
 assert.equal((await (await accessPeriod('status',{token:await token(dead)},req('10.0.0.3'))).json()).subscription.trial.active,false);
 await assert.rejects(requireTools(dead),e=>e.status===403);
 // the month ends on the database's clock
 await sql`update hashcod_shared.trials set started_at=now()-interval '31 days' where period_id=${a}`;
 assert.equal((await trialStatus(a)).active,false); await assert.rejects(requireTools(a),e=>e.status===403,'after the month the tools are paid again');
 await sql`update hashcod_shared.trials set started_at=now()-interval '29 days' where period_id=${a}`; await requireTools(a);
 // a paid subscription opens the tools too
 const paid=uuid(); await sql`insert into hashcod_shared.subscriptions(period_id,plan,expires_at) values (${paid},'monthly',now()+interval '30 days')`; await requireTools(paid); await requirePro(paid);
 // one network cannot start more than 5 in 30 days
 const ids=[]; for(let i=0;i<7;i++){const id=uuid(); ids.push(id); await sql`insert into hashcod_shared.access_periods(id,days,expires_at) values (${id},10,floor(extract(epoch from now()))::bigint+86400)`; await startTrial(id,req('203.0.113.9, 10.9.9.9'));}
 const actives=await Promise.all(ids.map(async id=>(await trialStatus(id)).active)); assert.equal(actives.filter(Boolean).length,5,'5 trials per network'); assert.equal(actives.slice(5).some(Boolean),false);
 // concurrent starts for one session leave one row
 const race=uuid(); await Promise.all(Array.from({length:6},()=>startTrial(race,req('198.51.100.7')))); assert.equal(Number((await sql`select count(*)::int n from hashcod_shared.trials where period_id=${race}`)[0].n),1);
 assert.equal(Number((await sql`select count(*)::int n from hashcod_shared.trial_starts where ip_hash=${await mac('trial-network|198.51.100.7')}`)[0].n),1,'one start recorded');
 // HASHCOD_TRIAL_DAYS=0 turns it off; the length is configurable
 env.HASHCOD_TRIAL_DAYS='0'; const off=uuid(); await sql`insert into hashcod_shared.access_periods(id,days,expires_at) values (${off},10,floor(extract(epoch from now()))::bigint+86400)`;
 await startTrial(off,req('192.0.2.1')); assert.equal((await trialStatus(a)).active,false,'off means off, for everyone'); env.HASHCOD_TRIAL_DAYS='7';
 await sql`update hashcod_shared.trials set started_at=now()-interval '8 days' where period_id=${a}`; assert.equal((await trialStatus(a)).active,false,'7 days configured'); delete env.HASHCOD_TRIAL_DAYS;
 console.log('Actual PostgreSQL: free month starts on first sight, opens tools but not paid features, ends on the server clock, capped per network, configurable and switchable off');
}finally{await sql.end();}})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
