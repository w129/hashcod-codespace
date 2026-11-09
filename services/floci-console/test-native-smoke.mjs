import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {createKorniaPreview, resizeWithKornia} from './kornia-preview.ts';

// Small deterministic PNG fixture; the native Rust suite also covers JPEG/alpha and bombs.
function chunk(type,body){
  const data=Buffer.concat([Buffer.from(type),body]);let crc=0xffffffff;
  for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const out=Buffer.alloc(data.length+8);out.writeUInt32BE(body.length);data.copy(out,4);out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;
}
const header=Buffer.alloc(13);header.writeUInt32BE(16,0);header.writeUInt32BE(8,4);header[8]=8;header[9]=6;
const pixels=Buffer.alloc((16*4+1)*8,120);for(let i=0;i<8;i++)pixels[i*(16*4+1)]=0;
const input=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
const output=await resizeWithKornia(input,new AbortController().signal);
const result=Buffer.from(output);assert.equal(result.readUInt32BE(16),16);assert.equal(result.readUInt32BE(20),8);
await assert.rejects(resizeWithKornia(Buffer.from('invalid'),new AbortController().signal));
const preview=createKorniaPreview(()=>new Response(input));
const response=await preview(new Request('http://private/api/clouds/aws/services/storage/resources/bucket/object?key=photo.png&hashcod_thumbnail=768'));
assert.equal(response.status,200);assert.equal(response.headers.get('x-hashcod-thumbnail'),'1');
assert.deepEqual(Buffer.from(await response.arrayBuffer()),result);
console.log('PASS: real native Kornia stdin/stdout, validation and preview handler integration');
