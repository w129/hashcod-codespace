import assert from 'node:assert/strict';
import {pngCapturePlan,pngFileName,PNG_MAX_SIDE,PNG_MAX_PIXELS} from '../../first-screen-branched-menu-build/code-editor/png-layout.mjs';
assert.equal(pngFileName('src/proyecto.MARKDOWN'),'proyecto.png');
assert.equal(pngFileName('src\\proyecto.md'),'proyecto.png');
assert.deepEqual(pngCapturePlan(704,1000),{width:704,height:1000,scale:2,pixelWidth:1408,pixelHeight:2000});
assert.equal(pngCapturePlan(704,0).pixelHeight,2);
for(let height=1;height<=PNG_MAX_SIDE;height+=137){
 const plan=pngCapturePlan(704,height);
 assert.ok(plan.scale>=1&&plan.scale<=2);
 assert.ok(plan.pixelHeight<=PNG_MAX_SIDE&&plan.pixelWidth<=PNG_MAX_SIDE);
 assert.ok(plan.pixelWidth*plan.pixelHeight<=PNG_MAX_PIXELS);
 assert.equal(plan.height,height);
}
assert.throws(()=>pngCapturePlan(704,PNG_MAX_SIDE+1),/demasiado largo/);
assert.throws(()=>pngCapturePlan(NaN,10),/Dimensiones/);
assert.throws(()=>pngCapturePlan(0,10),/Dimensiones/);
console.log('Full-document PNG layout tests passed.');
