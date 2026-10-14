'use strict';
// Isolated PostgreSQL engine only; never connects to the user's live database.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),esbuild=require('esbuild');
const db=new PGlite();let tail=Promise.resolve();
function tag(strings,...values){let text=strings[0];values.forEach((v,i)=>text+='$'+(i+1)+strings[i+1]);return db.query(text,values).then(r=>r.rows);}
tag.begin=async fn=>{const previous=tail;let release;tail=new Promise(r=>release=r);await previous;try{return await db.transaction(tx=>{const tagged=(strings,...values)=>{let text=strings[0];values.forEach((v,i)=>text+='$'+(i+1)+strings[i+1]);return tx.query(text,values).then(r=>r.rows);};return fn(tagged);});}finally{release();}};
const admin=crypto.randomUUID(),owner=crypto.randomUUID(),other=crypto.randomUUID();
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const core={sql:tag,fail,mac:async v=>crypto.createHmac('sha256','isolated-fixture').update(v).digest('hex'),rate:async()=>{},json:v=>Response.json(v),openTicket:async value=>{if(value!=='fixture-admin')fail(403,'Admin required');return{kind:'tokenization-admin',period:admin,revision:'fixture'};}};
const modules={};function load(name){if(modules[name])return modules[name];const module={exports:{}};const source=esbuild.transformSync(fs.readFileSync('supabase/functions/hashcod-shared-cloud/'+name,'utf8'),{loader:'ts',format:'cjs'}).code;vm.runInNewContext(source,{module,exports:module.exports,require:p=>p==='./core.ts'?core:load(p.slice(2)),crypto:crypto.webcrypto,Uint8Array,Uint32Array,Response,Date});return modules[name]=module.exports;}
(async()=>{try{
await db.exec(`create schema hashcod_shared;create role anon;create role authenticated;
create table hashcod_shared.access_periods(id uuid primary key,days integer,expires_at bigint);
create table hashcod_shared.tokenization_config(id integer primary key,revision text);insert into hashcod_shared.tokenization_config values(1,'fixture');
create table hashcod_shared.tokenization_requests(period_id uuid,created_at timestamptz);
create table hashcod_shared.rate_limits(key text primary key,started timestamptz,attempts integer);`);
await db.exec(fs.readFileSync('supabase/migrations/20261009005822_pro_subscription_access.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261014135639_founder_price.sql','utf8'));
const {subscription,subscriptionStatus}=load('subscription.ts'),{founder,founderOffer,founderSource}=load('founder.ts');
const req=new Request('https://fixture.invalid',{method:'POST'}),auth={adminTicket:'fixture-admin'};
const issue=async(target=owner,offer='founder')=>(await subscription('issue',admin,{...auth,reference:target,plan:'monthly',offer,price:1,expiresAt:9999999999},req)).json();
const redeem=async(code,target=owner)=>(await subscription('redeem',target,{code,plan:'yearly',price:1,founder:true},req)).json();
const register=async(target=owner,data={utm_source:'instagram'})=>(await founder('register',target,data)).json();
await assert.rejects(founder('admin',owner,{}),e=>e.status===403);
await assert.rejects(founder('set_open',other,{...auth,open:true}),e=>e.status===403);
assert.throws(()=>founderSource('x'.repeat(41)),e=>e.status===400);
await register();assert.equal((await founderOffer()).used,0,'Registration/click never consumes a seat');
await assert.rejects(issue(),e=>e.status===409,'Offer starts closed');
await founder('set_open',admin,{...auth,open:true});
const quoted=crypto.randomUUID();await register(quoted);await founder('set_open',admin,{...auth,open:false});await assert.rejects(issue(quoted,'registered'),e=>e.status===409,'Paid US10 quote may not silently become US20');await register(quoted);const normalQuote=await issue(quoted,'registered');assert.equal(normalQuote.priceUsdCents,2000);await founder('set_open',admin,{...auth,open:true});
const first=await issue();assert.equal(first.priceUsdCents,1000);assert.equal(first.founder,true);assert.match(first.code,/^\d{6}$/);
assert.equal((await founderOffer()).used,0,'Issuance is only a pending reservation');
const stored=(await tag`select code_hash from hashcod_shared.subscription_codes where period_id=${owner}`)[0];assert.notEqual(stored.code_hash,first.code);
await assert.rejects(redeem(first.code,other),e=>e.status===403);
const bought=await redeem(first.code);assert.equal(bought.subscription.founder,true);assert.equal(bought.subscription.priceUsdCents,1000);assert.equal((await founderOffer()).used,1);
await assert.rejects(redeem(first.code),e=>e.status===403);
const unusedYear=await subscription('issue',admin,{...auth,reference:owner,plan:'yearly'},req);assert.equal((await subscriptionStatus(owner)).founder,true,'Unredeemed annual code cannot revoke founder');
const renew=await issue(owner,'');await redeem(renew.code);assert.equal((await founderOffer()).used,1,'Renewal retains price without using a new seat');
const yearCode=await (await subscription('issue',admin,{...auth,reference:owner,plan:'yearly'},req)).json();assert.equal(yearCode.priceUsdCents,null,'Campaign must not invent founder annual price');await redeem(yearCode.code);const monthAfterYear=await issue(owner,'');assert.equal(monthAfterYear.priceUsdCents,1000,'Uninterrupted annual switch preserves founder monthly renewal');await redeem(monthAfterYear.code);
const invitation=(await founder('invite',owner,{})).json();const token=new URL((await invitation).invitationUrl).searchParams.get('invite');
await founder('invite',owner,{});await assert.rejects(founder('invite',owner,{}),e=>e.status===409);
await register(other,{utm_source:'referido',invite:token});await assert.rejects(register(crypto.randomUUID(),{invite:token}),e=>e.status===403);
const invited=await issue(other);await redeem(invited.code,other);assert.equal((await founderOffer()).used,2,'Invitations share the same capacity');
await founder('cancel',admin,{...auth,reference:owner});assert.equal((await (await founder('status',owner,{})).json()).requestedFounder,false,'Canceled founder gets normal quote even while public offer open');
const returnCode=await issue(owner,'');assert.equal(returnCode.founder,false);assert.equal(returnCode.priceUsdCents,2000);await redeem(returnCode.code);assert.equal((await subscriptionStatus(owner)).founder,false);assert.equal((await founderOffer()).used,2,'Canceled seats are historical and never returned');
const pending=[];for(let i=0;i<48;i++){const id=crypto.randomUUID();await register(id);pending.push({id,...await issue(id)});}
assert.equal((await founderOffer()).used,2);assert.equal((await founderOffer()).available,false,'Pending confirmed payments block new founder offers without inflating occupied count');
const extra=crypto.randomUUID();await register(extra);await assert.rejects(issue(extra),e=>e.status===409);
await Promise.all(pending.map(p=>redeem(p.code,p.id)));assert.equal((await founderOffer()).used,50);
await founder('set_open',admin,{...auth,open:false});const renewalAfterClose=await issue(other,'');assert.equal(renewalAfterClose.founder,true);
for(let i=0;i<25;i++)await subscription('consume_ai',other,{paid:true,byok:true},req);await assert.rejects(subscription('consume_ai',other,{byok:true},req),e=>e.status===429);
await tag`update hashcod_shared.ai_monthly_usage set month_utc=month_utc-interval '1 month'`;await subscription('consume_ai',other,{},req);
const status=await (await founder('admin',admin,auth)).json();assert.equal(status.offer.used,50);assert.equal(status.sources.find(s=>s.utmSource==='referido').founders,1);
const permissions=await db.query("select relname,relrowsecurity from pg_class where relname like 'founder_%'");assert(permissions.rows.filter(r=>!r.relname.includes('pkey')&&!r.relname.includes('key')).every(r=>r.relrowsecurity||r.relname==='founder_pending'));
console.log('PASS: isolated PostgreSQL migration, admin auth, bounded UTM, no-click allocation, server price/term, HMAC codes, owner binding, replay, renewal, 2 invitations, invitation single-use, canceled discount lost, pending50 cap, concurrent redemptions, offer close, UTM stats, central25/month IA, UTC reset and private tables.');
}finally{await db.close();}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
