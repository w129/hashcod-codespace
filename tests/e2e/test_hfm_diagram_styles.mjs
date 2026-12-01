import assert from 'node:assert/strict';
import {DIAGRAM_STYLES,editDiagramStyle} from '../../first-screen-branched-menu-build/code-editor/diagram-styles.mjs';
import {parseDiagram,makeDiagram,DIAGRAM_SOURCE} from '../../first-screen-branched-menu-build/code-editor/hfm-diagram.mjs';
class Node {constructor(tag){this.tag=tag;this.attrs={};this.children=[];this.textContent='';}setAttribute(k,v){this.attrs[k]=String(v);}append(...nodes){this.children.push(...nodes);}}
globalThis.document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t)};
const walk=n=>[n,...n.children.flatMap(walk)];
const body=DIAGRAM_SOURCE,block='~~~hashcod-diagram\n'+body+'\n~~~',doc=block+'\n\n'+block+'\n';
for(const [style] of DIAGRAM_STYLES){
 const change=editDiagramStyle(doc,{source:body,index:1,total:2,style});
 assert.ok(change);
 assert.ok((doc.slice(0,change.from)+change.insert+doc.slice(change.to)).startsWith(block+'\n\n'));
 const graph=parseDiagram(change.insert);
 assert.equal(graph.style,style);
 assert.deepEqual(graph.nodes,parseDiagram(body).nodes);
 assert.deepEqual(graph.links,parseDiagram(body).links);
 const fig=makeDiagram(graph,{source:body,index:1,total:2});
 assert.equal(fig.attrs['data-diagram-style'],style);
 assert.equal(walk(fig).filter(n=>n.tag==='option').length,6);
 assert.equal(walk(fig).filter(n=>n.tag==='option'&&'selected' in n.attrs).length,1);
 assert.equal(walk(makeDiagram(graph)).filter(n=>n.tag==='select').length,0);
}
assert.equal(editDiagramStyle(doc,{source:body,index:1,total:1,style:'flow'}),null);
assert.equal(editDiagramStyle(doc,{source:body,index:1,total:2,style:'unknown'}),null);
const json=JSON.stringify({nodes:[{id:'a',unknown:12}],links:[],custom:'retained'});
const change=editDiagramStyle('~~~hashcod-diagram\n'+json+'\n~~~',{source:json,index:0,total:1,style:'beam'});
assert.equal(JSON.parse(change.insert).custom,'retained');
assert.equal(JSON.parse(change.insert).nodes[0].unknown,12);
assert.equal(parseDiagram(change.insert).style,'beam');
const crlf=block.replace(/\n/g,'\r\n');
assert.ok(editDiagramStyle(crlf,{source:body,index:0,total:1,style:'technical'}).insert.startsWith('style "technical"\r\n'));
assert.equal(editDiagramStyle('~~~~text\n'+block+'\n~~~~',{source:body,index:0,total:1,style:'flow'}),null);
console.log('HFM diagram styles regression checks passed.');
