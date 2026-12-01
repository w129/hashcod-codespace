import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {DIAGRAM_SOURCE,DIAGRAM_EXAMPLE,parseDiagram,layoutDiagram,routeDiagramEdge,makeDiagram,decorateDiagrams} from '../../first-screen-branched-menu-build/code-editor/hfm-diagram.mjs';
const sample=parseDiagram(DIAGRAM_EXAMPLE);
assert.equal(sample.nodes.length,3);
assert.equal(sample.links.length,2);
const g=parseDiagram(JSON.stringify({title:'Graphify',directed:false,nodes:[{id:1,label:'Raíz',community:0},{id:'2',label:'Hijo',community_name:'Core'},{id:'c',label:'Ciclo'},{id:'d',label:'Aislado'}],links:[{source:1,target:'2',relation:'calls',confidence:'EXTRACTED'},{source:'2',target:'c',confidence:'INFERRED'},{source:'c',target:'2'},{source:'c',target:'c'}]}));
assert.equal(g.directed,false);
assert.equal(g.nodes[0].community,'0');
assert.equal(g.links[1].confidence,'INFERRED');
const p=layoutDiagram(g);
assert.equal(p.positions.size,4);
assert.deepEqual([...p.positions],[...layoutDiagram(g).positions]);
for(const n of p.positions.values()){assert.ok(n.x>=0&&n.y>=0&&n.x+n.w<=p.width&&n.y+n.h<=p.height);}
assert.equal(parseDiagram('{"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"source":"a","target":"b"}]}').links.length,1);
for(const input of ['bad','{"nodes":[],"links":[]}','{"nodes":[{"id":"a"},{"id":"a"}],"links":[]}','{"nodes":[{"id":"a"}],"links":[{"source":"a","target":"b"}]}',JSON.stringify({nodes:Array.from({length:49},(_,i)=>({id:i})),links:[]}),JSON.stringify({nodes:[{id:"a"}],links:Array.from({length:121},()=>({source:"a",target:"a"}))}),' '.repeat(262145)])assert.throws(()=>parseDiagram(input));
class Node {constructor(tag){this.tag=tag;this.attrs={};this.children=[];this.textContent='';}setAttribute(k,v){this.attrs[k]=String(v);}append(...nodes){this.children.push(...nodes);}}
globalThis.document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t)};
const walk=n=>[n,...n.children.flatMap(walk)];
const svg=makeDiagram(g);
assert.equal(walk(svg).filter(n=>n.tag==='rect').length,4);
assert.ok(walk(svg).some(n=>n.attrs['stroke-dasharray']==='5 4'));
assert.ok(walk(svg).some(n=>n.tag==='desc'));
const malicious=makeDiagram(parseDiagram(JSON.stringify({title:'<script>bad</script>',nodes:[{id:'x',label:'<img onerror=x>'}],links:[]})));
assert.ok(walk(malicious).every(n=>n.tag!=='script'&&n.tag!=='img'));
let replaced;decorateDiagrams({querySelectorAll:()=>[{textContent:DIAGRAM_EXAMPLE,parentElement:{replaceWith:n=>replaced=n}}]});
assert.equal(replaced.tag,'figure');
let error;decorateDiagrams({querySelectorAll:()=>[{textContent:'bad',parentElement:{before:n=>error=n}}]});
assert.equal(error.attrs.role,'status');
console.log('HFM diagram regression checks passed.');

const sourceGraph=parseDiagram(DIAGRAM_SOURCE);
assert.equal(sourceGraph.nodes.length,3);
assert.equal(sourceGraph.nodes[0].shape,'start');
assert.equal(sourceGraph.nodes[2].shape,'end');
const decisionGraph=parseDiagram('node a "¿Correcto?" decision\nnode b "Fin" end\na -> b "Sí"');
assert.equal(decisionGraph.links[0].relation,'Sí');
assert.ok(walk(makeDiagram(decisionGraph)).some(n=>n.tag==='polygon'));
assert.throws(()=>parseDiagram('node a "A"\na -> b'));


 // Keep all paths of the original icon and route loops/returns within the canvas.
const artwork=readFileSync(new URL('../../first-screen-branched-menu-build/code-editor/MarkdownGraphifyIcon.jsx',import.meta.url),'utf8');
assert.equal((artwork.match(/<path\b/g)||[]).length,3);
assert.match(artwork,/<circle cx="768" cy="199" r="12"/);
for(let count=1;count<=48;count++){
 const nodes=Array.from({length:count},(_,i)=>({id:i,label:'Nodo '+i,shape:i%3===0?'decision':'step'})),links=[];
 for(let i=0;i<count;i++){links.push({source:i,target:(i+1)%count});if(i%3===0)links.push({source:i,target:i});if(i%4===0)links.push({source:i,target:(i+7)%count});}
 const graph=parseDiagram(JSON.stringify({nodes,links})),layout=layoutDiagram(graph);
 for(const [i,e] of graph.links.entries()){
  const points=routeDiagramEdge(layout.positions.get(e.source),layout.positions.get(e.target),layout.channel,i);
  assert.ok(points.every(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0&&x<=layout.width&&y<=layout.height));
 }
}
