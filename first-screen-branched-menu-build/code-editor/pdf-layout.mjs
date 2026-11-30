// PDF page slicing works in CSS pixels, without altering the Markdown document.
// Avoid splitting a line of text, image, or vector when a safe cut is available.
export const PDF_PAGE={width:595.28,height:841.89,margin:34.02,cssWidth:704};
export function pageSlices(height,limit,intervals=[]){
 if(!Number.isFinite(height)||height<0||!Number.isFinite(limit)||limit<1)throw Error('Dimensiones inválidas.');
 height=Math.max(1,Math.ceil(height));limit=Math.floor(limit);
 const protectedRanges=intervals.filter(r=>Number.isFinite(r[0])&&Number.isFinite(r[1])&&r[1]>r[0]).sort((a,b)=>a[0]-b[0]);
 const merged=[];
 for(const [a,b] of protectedRanges){const prev=merged.at(-1);if(prev&&a<prev[1])prev[1]=Math.max(prev[1],b);else merged.push([a,b]);}
 const pages=[];let top=0;
 while(top<height){
  let bottom=Math.min(height,top+limit);
  if(bottom<height){
   const crossing=merged.find(([a,b])=>a<bottom&&b>bottom);
   if(crossing){const candidate=Math.floor(crossing[0]);if(candidate>top+limit*.25)bottom=candidate;}
  }
  pages.push({top,height:bottom-top});top=bottom;
  if(pages.length>40)throw Error('El PDF supera el límite de 40 páginas. Divide el documento.');
 }
 return pages;
}
export function pdfFileName(name){return (String(name||'documento').split(/[\\/]/).pop().replace(/\.(md|markdown)$/i,'')||'documento')+'.pdf';}
