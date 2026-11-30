import assert from 'node:assert/strict';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { countDocumentTokens, TOKEN_ENCODING } from './document-tokens.mjs';
assert.equal(TOKEN_ENCODING,'o200k_base');
for(const [doc,n] of [['',0],['hello',1],['hello world',2],['Hello, world!',4]])assert.equal(await countDocumentTokens(doc),n);
for(const doc of ['# Título\n\n**Hola** mundo','---\nname: ruta\n---\n','~~~hashcod-trace\n{"id":"a"}\nEditar\n---code---\nconst x=1;\n~~~','<|endoftext|>','  \n\n','mañana 🐼 中文']){
 assert.equal(await countDocumentTokens(doc),encode(doc,{disallowedSpecial:new Set()}).length);
}
await assert.rejects(countDocumentTokens(null),TypeError);
console.log('Document BPE token counts passed.');
