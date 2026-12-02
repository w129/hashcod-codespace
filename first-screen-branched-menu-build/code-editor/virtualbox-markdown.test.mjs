import test from 'node:test';
import assert from 'node:assert/strict';
import {vmSource,vmBlocks,captureChange} from './virtualbox-markdown.mjs';
const id='12345678-1234-1234-1234-123456789abc',source=vmSource(id),img='data:image/jpeg;base64,AAAA';
test('fence and captures',()=>{assert.equal(vmBlocks(source)[0].id,id);assert.equal(captureChange(source,id,img).from,source.length);assert.equal(captureChange(source+'\n'+source,id,img),null);assert.equal(captureChange(source,id,'https://example.com'),null);});
test('no nested code activation',()=>{assert.equal(vmBlocks('~~~~text\n'+source+'\n~~~~').length,0);assert.equal(vmBlocks(source.replace('~~~','~~~text')).length,0);});
