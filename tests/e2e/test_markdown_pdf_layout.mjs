import assert from 'node:assert/strict';
import {pageSlices,pdfFileName,PDF_PAGE} from '../../first-screen-branched-menu-build/code-editor/pdf-layout.mjs';
assert.deepEqual(pageSlices(0,100),[{top:0,height:1}]);
assert.deepEqual(pageSlices(240,100),[{top:0,height:100},{top:100,height:100},{top:200,height:40}]);
assert.equal(pageSlices(180,100,[[90,110]])[0].height,90);
assert.equal(pageSlices(180,100,[[70,95],[90,120]])[0].height,70);
assert.equal(pageSlices(300,100,[[0,300]]).length,3);
assert.equal(pdfFileName('src/demo.MARKDOWN'),'demo.pdf');
assert.equal(pdfFileName('demo.md'),'demo.pdf');
assert.throws(()=>pageSlices(4100,100),/40 páginas/);
assert.throws(()=>pageSlices(NaN,100));
const limit=Math.floor((PDF_PAGE.height-2*PDF_PAGE.margin)/( (PDF_PAGE.width-2*PDF_PAGE.margin)/PDF_PAGE.cssWidth ));
for(let height=1;height<10000;height+=137){
 const pages=pageSlices(height,limit,[[limit-12,limit+12]]);
 assert.equal(pages.reduce((sum,p)=>sum+p.height,0),height);
 for(let i=0;i<pages.length;i++){assert.ok(pages[i].height>0&&pages[i].height<=limit);if(i)assert.equal(pages[i].top,pages[i-1].top+pages[i-1].height);}
}
console.log('Markdown PDF pagination tests passed.');
