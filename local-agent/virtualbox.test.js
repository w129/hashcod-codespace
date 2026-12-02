'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {makeVirtualBox,parseList}=require('./virtualbox');
const id='12345678-1234-1234-1234-123456789abc';
test('fixed operation arguments and unknown machines',async()=>{const calls=[];const req=makeVirtualBox({run:async args=>{calls.push(args);return args[0]==='list'?'"Test" {'+id+'}':'';}});assert.equal(parseList('"Test" {'+id+'}')[0].id,id);await req({op:'start',id});assert.deepEqual(calls.at(-1),['startvm',id,'--type','gui']);await assert.rejects(req({op:'start',id:'--help'}));await assert.rejects(req({op:'constructor',id}));await assert.rejects(req({op:'start',id:'00000000-0000-0000-0000-000000000000'}));});
