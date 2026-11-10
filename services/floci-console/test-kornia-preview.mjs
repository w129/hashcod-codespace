import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createKorniaPreview, resizeWithKornia} from './kornia-preview.ts';

// Deterministic processor seam: native decoding/encoding is tested by cargo test.
const png=(w=16,h=8)=>{const b=Buffer.alloc(40);Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(b);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b;};
const route='/api/clouds/aws/services/storage/resources/bucket/object?key=folder%2Ftest.png';
const request=(suffix='&hashcod_thumbnail=768',init={})=>new Request('http://private'+route+suffix,init);
const output=png();

test('only the exact read-only thumbnail route is intercepted',async()=>{
  let calls=0;const handle=createKorniaPreview(()=>{calls++;return new Response(png());},{resize:async()=>output});
  assert.equal(await handle(request('')),null);
  for(const r of [request('&hashcod_thumbnail=1'),request('&hashcod_thumbnail=768&hashcod_thumbnail=768'),request('&hashcod_thumbnail=768',{method:'POST'}),new Request('http://private/api/health?hashcod_thumbnail=768')]){
    assert.equal((await handle(r)).status,400);
  }
  assert.equal(calls,0);
});

test('fresh source is re-read, content cache is bounded and originals are untouched',async()=>{
  let source=png(100,50),reads=0,resizes=0;
  const handle=createKorniaPreview(r=>{reads++;assert.equal(new URL(r.url).searchParams.has('hashcod_thumbnail'),false);return new Response(source);},{resize:async()=>{resizes++;return output;}});
  for(let i=0;i<2;i++){
    const res=await handle(request());assert.equal(res.status,200);assert.equal(res.headers.get('x-hashcod-thumbnail'),'1');assert.equal(res.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await res.arrayBuffer()),output);
  }
  assert.equal(reads,2);assert.equal(resizes,1);
  for(let i=0;i<17;i++){source=png(200+i,50);await handle(request());}
  source=png(100,50);await handle(request());assert.equal(resizes,19,'least recently used entry was evicted');
});

test('untrusted source failures and output are never marked inline',async()=>{
  for(const response of [()=>new Response('private diagnostic',{status:403}),()=>new Response('not an image'),()=>new Response(png(),{headers:{'content-length':String(9*1024*1024)}}),()=>new Response(new Uint8Array(8*1024*1024+1))]){
    const handle=createKorniaPreview(response,{resize:async()=>output});const res=await handle(request());
    assert.ok([413,422].includes(res.status));assert.equal(res.headers.get('x-hashcod-thumbnail'),null);assert.doesNotMatch(await res.text(),/private diagnostic/);
  }
  for(const bad of [new Uint8Array(),Buffer.from('<svg/>'),png(769,1),png(1,0),new Uint8Array(2*1024*1024+1)]){
    const handle=createKorniaPreview(()=>new Response(png()),{resize:async()=>bad});assert.equal((await handle(request())).status,422);
  }
});

test('busy slot spans work and abort, with no orphan concurrency',async()=>{
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const handle=createKorniaPreview(()=>new Response(png()),{resize:async()=>{await pending;return output;}});
  const controller=new AbortController();const first=handle(request('&hashcod_thumbnail=768',{signal:controller.signal}));
  assert.equal((await handle(request())).status,429);
  controller.abort();assert.equal((await first).status,504);
  assert.equal((await handle(request())).status,429,'SDK ignoring abort retains slot');
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await handle(request())).status,200);
});

test('PNG or JPEG input passes to native decoder; already-small input never bypasses output validation',async()=>{
  const jpeg=Buffer.from([255,216,255,1]);
  const handle=createKorniaPreview(()=>new Response(jpeg),{resize:async bytes=>{assert.deepEqual(Buffer.from(bytes),jpeg);return output;}});
  const res=await handle(request());assert.deepEqual(Buffer.from(await res.arrayBuffer()),output);
});

test('real subprocess contract: missing binary, invalid output, abort, fixed argv and clean environment',async()=>{
  await assert.rejects(resizeWithKornia(png(),new AbortController().signal,'/missing/hashcod-thumbnail'));
  const controller=new AbortController();controller.abort();await assert.rejects(resizeWithKornia(png(),controller.signal));
  const dir=await mkdtemp(path.join(tmpdir(),'hashcod-thumbnail-'));
  try{
    const binary=path.join(dir,'processor');
    await writeFile(binary,`#!${process.execPath}\nconst chunks=[];process.stdin.on('data',b=>chunks.push(b));process.stdin.on('end',()=>{if(process.argv[2]!=='768'||process.env.AWS_SECRET_ACCESS_KEY||process.env.RAYON_NUM_THREADS!=='2')process.exit(2);process.stdout.write(Buffer.concat(chunks));});`,{mode:0o700});
    assert.deepEqual(Buffer.from(await resizeWithKornia(output,new AbortController().signal,binary)),output);
    await assert.rejects(resizeWithKornia(Buffer.from('invalid'),new AbortController().signal,binary));
  }finally{await rm(dir,{recursive:true,force:true});}
});
