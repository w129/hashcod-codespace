import { PDF_PAGE, pageSlices, pdfFileName } from './pdf-layout.mjs';
import { pngCapturePlan,pngFileName } from './png-layout.mjs';

function deadline(promise, ms, message){
 let timer;
 return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms);})]).finally(()=>clearTimeout(timer));
}
// html2canvas builds its copy of the page with this document's createElement and adds a <style> of its own (it hides the
// ::before/::after it repaints); once the copy is placed in its iframe, which inherits the page's CSP, that style is blocked and the
// pseudo-elements would show twice. During a capture, <style> elements get the page's own nonce, so the CSP stays strict.
async function withStyleNonce(run){
 const nonce=document.querySelector('script[nonce],style[nonce],link[nonce]')?.nonce||'';
 if(!nonce)return run();
 const own=Object.prototype.hasOwnProperty.call(document,'createElement'),previous=document.createElement;
 document.createElement=function(tag,options){const el=previous.call(this,tag,options);if(String(tag).toLowerCase()==='style')el.nonce=nonce;return el;};
 try{return await run();}finally{if(own)document.createElement=previous;else delete document.createElement;}
}
async function prepareImages(root){
 const images=[...root.querySelectorAll('img')].filter(img=>!img.closest('[hidden]'));
 await Promise.all(images.map(async img=>{
  const src=img.getAttribute('src');
  if(!src)throw Error('Hay una imagen sin origen. Corrígela antes de exportar.');
  const url=new URL(src,document.baseURI);
  if(/^https?:$/.test(url.protocol)&&url.origin!==location.origin){
   img.removeAttribute('srcset');img.removeAttribute('src');img.crossOrigin='anonymous';img.src=url.href;
  }
  img.loading='eager';
  await deadline(img.decode(),12000,'No se pudo cargar una imagen a tiempo.').catch(()=>{throw Error('Una imagen no está disponible para exportar (origen o permisos CORS).');});
  if(!img.naturalWidth)throw Error('No se pudo cargar una imagen del documento.');
 }));
}
function protectedRanges(root){
 const start=root.getBoundingClientRect().top, ranges=[];
 const add=rect=>{if(rect.width&&rect.height)ranges.push([rect.top-start,rect.bottom-start]);};
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 let node;while((node=walker.nextNode())){
  if(!node.textContent.trim()||node.parentElement?.closest('[hidden],svg'))continue;
  const range=document.createRange();range.selectNodeContents(node);
  for(const rect of range.getClientRects())add(rect);
 }
 for(const el of root.querySelectorAll('img,svg,hr,input[type=checkbox],.hce-language-head'))if(!el.closest('[hidden]'))add(el.getBoundingClientRect());
 return ranges;
}
function pngBlob(canvas){
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if(!blob){reject(Error('No se pudo generar la imagen del documento.'));return;}
  resolve(blob);
 },'image/png'));
}
const pngBytes=async canvas=>(await pngBlob(canvas)).arrayBuffer();

// The renderer is shared with the editor and Markdown Container. The source remains on the device.
// The PDF is a visual snapshot, not a second interpretation of the Markdown syntax.
async function withRenderedDocument({doc,dark=false,renderMarkdown,png=false},capture){
 const html=await renderMarkdown(doc,{readOnly:true});
 const host=document.createElement('div');host.className='hce-block hce-pdf-capture'+(dark?' is-dark':'')+(png?' hce-png-capture':'');
 host.setAttribute('aria-hidden','true');host.inert=true;
 const root=document.createElement('div');root.className='hce-md';root.innerHTML=html;
 host.append(root);document.body.append(host);
 try{
  // Freeze computed diagram paint into the SVG so raster exporters retain the active theme.
  for(const node of root.querySelectorAll('.hce-diagram-svg rect,.hce-diagram-svg circle,.hce-diagram-svg ellipse,.hce-diagram-svg polygon,.hce-diagram-svg line,.hce-diagram-svg path,.hce-diagram-svg text')){
   const style=getComputedStyle(node);
   for(const prop of ['fill','stroke','stroke-width','font-weight'])if(style[prop])node.setAttribute(prop,style[prop]);
  }
  await prepareImages(root);
  if(document.fonts?.ready)await deadline(document.fonts.ready,5000,'Las fuentes no se cargaron a tiempo.').catch(()=>{});
  return await capture(root);
 }finally{host.remove();}
}

export async function exportMarkdownPdf({doc,name,dark=false,renderMarkdown}){
 const [{default:html2canvas},{PDFDocument,rgb}]=await Promise.all([import('html2canvas-pro'),import('pdf-lib')]);
 return withRenderedDocument({doc,dark,renderMarkdown},async root=>{
  const {width,height,margin,cssWidth}=PDF_PAGE;
  const usableWidth=width-margin*2,scale=usableWidth/cssWidth;
  const maxHeight=Math.floor((height-margin*2)/scale);
  const fullHeight=Math.max(root.scrollHeight,root.getBoundingClientRect().height,1);
  const slices=pageSlices(fullHeight,maxHeight,protectedRanges(root));
  const pdf=await PDFDocument.create();pdf.setTitle(pdfFileName(name));pdf.setCreator('Hashcod Codespace');
  const background=dark?'#0d0d0f':'#ffffff';
  const color=dark?rgb(13/255,13/255,15/255):rgb(1,1,1);
  // Capture individual pages rather than allocate one extremely tall canvas.
  for(const slice of slices){
   const canvas=await withStyleNonce(()=>html2canvas(root,{x:0,y:slice.top,width:cssWidth,height:slice.height,scale:2,backgroundColor:background,useCORS:true,allowTaint:false,logging:false,imageTimeout:12000,removeContainer:true}));
   try{
    const image=await pdf.embedPng(await pngBytes(canvas));
    const page=pdf.addPage([width,height]);
    page.drawRectangle({x:0,y:0,width,height,color});
    const drawHeight=slice.height*scale;
    page.drawImage(image,{x:margin,y:height-margin-drawHeight,width:usableWidth,height:drawHeight});
   }finally{canvas.width=0;canvas.height=0;}
  }
  return {filename:pdfFileName(name),blob:new Blob([await pdf.save()],{type:'application/pdf'}),pages:slices.length};
 });
}

// One continuous image of the entire rendered document, not the visible viewport.
export async function exportMarkdownPng({doc,name,dark=false,renderMarkdown}){
 const {default:html2canvas}=await import('html2canvas-pro');
 return withRenderedDocument({doc,dark,renderMarkdown,png:true},async root=>{
  const bounds=root.getBoundingClientRect();
  const plan=pngCapturePlan(Math.max(bounds.width,root.scrollWidth),Math.max(bounds.height,root.scrollHeight));
  const canvas=await withStyleNonce(()=>html2canvas(root,{x:0,y:0,width:plan.width,height:plan.height,scale:plan.scale,backgroundColor:dark?'#0d0d0f':'#ffffff',useCORS:true,allowTaint:false,logging:false,imageTimeout:12000,removeContainer:true}));
  try{
   if(canvas.width!==plan.pixelWidth||canvas.height!==plan.pixelHeight)throw Error('El navegador no pudo capturar el documento completo.');
   return {filename:pngFileName(name),blob:await pngBlob(canvas),width:canvas.width,height:canvas.height};
  }finally{canvas.width=0;canvas.height=0;}
 });
}
