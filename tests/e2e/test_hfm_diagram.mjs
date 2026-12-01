import assert from 'node:assert/strict';
import {DIAGRAM_TEMPLATE,parseDiagram,layoutDiagram,diagramSvg} from '../../first-screen-branched-menu-build/code-editor/diagram.mjs';
const sample=parseDiagram(DIAGRAM_TEMPLATE);
assert.equal(sample.nodes.length,3);assert.equal(sample.links.length,2);
const graph=parseDiagram('title "Proceso"\nnode a "¿Válido?" decision\nnode b "Correcto"\nnode c "Reintentar"\na -> b "Sí"\na -> c "No"\nc -> a');
assert.equal(graph.nodes[0].shape,'decision');assert.equal(graph.links[1].label,'No');
const json=parseDiagram(JSON.stringify({directed:false,nodes:[{id:1,label:'Uno'},{id:2,label:'Dos'}],links:[{source:1,target:2,relation:'imports'}]}));
assert.equal(json.links[0].label,'imports');assert.ok(!diagramSvg(json).includes('class="hce-diagram-arrow"'));
for(const g of [sample,graph,json,parseDiagram('node a "A"\na -> a "Ciclo"'),parseDiagram('node a "A"\nnode b "B"')]){
 const l=layoutDiagram(g);assert.deepEqual(l,layoutDiagram(g));
 assert.equal(l.nodes.length,g.nodes.length);assert.equal(l.links.length,g.links.length);
 for(const n of l.nodes)assert.ok(n.x>=0&&n.y>=0&&n.x+n.w<=l.width&&n.y+n.h<=l.height);
 for(const e of l.links)for(const p of e.points)assert.ok(p[0]>=0&&p[1]>=0&&p[0]<=l.width&&p[1]<=l.height);
}
for(const invalid of ['','{bad}','node a "A"\nnode a "B"','node a "A"\na -> b','node a "A" unknown','á'.repeat(32769)])assert.throws(()=>parseDiagram(invalid));
const escaped=diagramSvg(parseDiagram('node a "<script>alert(1)</script>"'));
assert.ok(escaped.includes('&lt;script&gt;'));assert.ok(!escaped.includes('<script>'));
console.log('HFM diagram model tests passed.');
