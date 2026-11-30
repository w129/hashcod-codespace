// Standalone HTML using the editor's read-only renderer and styles.
import editorCss from '../code-editor.css';
import traceCss from './markdown-trace.css';
const escapeHtml=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function htmlFileName(name){
 return (String(name||'documento').split(/[\\/]/).pop().replace(/\.(md|markdown)$/i,'')||'documento')+'.html';
}
export function portableUrl(value,base,image=false){
 if(!value)return null;
 if(!image&&value.startsWith('#'))return value;
 if(image&&/^data:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml)(?:;[^,]*)?,/i.test(value))return value;
 try{
  const url=new URL(value,base);
  if(url.username||url.password)return null;
  if(['http:','https:'].includes(url.protocol)||(!image&&['mailto:','tel:'].includes(url.protocol)))return url.href;
 }catch{}
 return null;
}
export function makePortableTrace(root){
 for(const row of root.querySelectorAll('.hmt-row[data-trace-block]')){
  const head=Array.from(row.children).find(n=>n.classList.contains('hmt-head'));
  const toggle=head&&Array.from(head.children).find(n=>n.matches('button.hmt-toggle[data-trace-action="toggle"]'));
  if(!toggle)continue;
  const bodies=Array.from(row.children).filter(n=>n.matches('.hmt-body,.hmt-more'));
  const label=document.createElement('span');label.className='hmt-toggle';
  label.append(...toggle.childNodes);toggle.replaceWith(label);
  if(!bodies.length)continue;
  const details=document.createElement('details');details.className='hce-export-trace';
  details.open=toggle.getAttribute('aria-expanded')==='true';
  const summary=document.createElement('summary');summary.className='hmt-head';
  summary.append(...head.childNodes);
  details.append(summary);
  for(const body of bodies){body.hidden=false;details.append(body);}
  head.replaceWith(details);
 }
}
const exportCss= [
 'html{min-height:100%;color-scheme:light;background:#fff}',
 'html.is-dark{color-scheme:dark;background:#0d0d0f}',
 'body{margin:0;min-height:100vh}',
 '.hce-export-document.hce-block{display:block;box-sizing:border-box;max-width:900px;min-height:100vh;margin:0 auto;border:0;border-radius:0;box-shadow:none;overflow:visible;background:var(--hce-editor-bg);color:var(--hce-fg)}',
 '.hce-export-document>.hce-md{box-sizing:border-box;height:auto;min-height:100vh;overflow:visible;padding:24px 28px 40px;overflow-wrap:anywhere}',
 '.hce-export-document .hmt-code{max-height:none}',
 '.hce-export-document .hmt-icon,.hce-export-document .hce-md-task{cursor:default}',
 '.hce-export-trace>summary{list-style:none;cursor:pointer}',
 '.hce-export-trace>summary::-webkit-details-marker{display:none}',
 '.hce-export-trace>summary .hmt-caret{transform:none}',
 '.hce-export-trace[open]>summary .hmt-caret{transform:rotate(90deg)}',
 '.hce-export-trace>summary:focus-visible{outline:2px solid var(--hmt-color);outline-offset:2px}',
 '@media(max-width:480px){.hce-export-document>.hce-md{padding:14px 18px 28px}}'
].join('\n');
export function htmlDocument({name,dark=false,html,css=editorCss+'\n'+traceCss+'\n'+exportCss}){
 const theme=dark?' is-dark':'';
 const safeCss=css.replace(/<\/style/gi,'<\\/style');
 return '<!doctype html>\n<html lang="es" class="'+theme.trim()+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: https: http:; base-uri \'none\'; form-action \'none\'"><title>'+escapeHtml(htmlFileName(name).replace(/\.html$/,''))+'</title><style>'+safeCss+'</style></head><body><main class="hce-block hce-export-document'+theme+'"><article class="hce-md">'+html+'</article></main></body></html>';
}
export async function exportMarkdownHtml({doc,name,dark=false,renderMarkdown}){
 const html=await renderMarkdown(doc,{readOnly:true});
 const template=document.createElement('template');template.innerHTML=html;
 const root=template.content;
 makePortableTrace(root);
 for(const a of root.querySelectorAll('a[href]')){
  const href=portableUrl(a.getAttribute('href'),document.baseURI);
  if(!href)a.removeAttribute('href');else a.setAttribute('href',href);
  a.removeAttribute('ping');
  if(href&&!href.startsWith('#')){a.target='_blank';a.rel='noopener noreferrer nofollow';}
 }
 for(const img of root.querySelectorAll('img')){
  const src=portableUrl(img.getAttribute('src'),document.baseURI,true);
  if(src)img.setAttribute('src',src);else img.removeAttribute('src');
  img.removeAttribute('srcset');img.setAttribute('referrerpolicy','no-referrer');
 }
 return {filename:htmlFileName(name),blob:new Blob([htmlDocument({name,dark,html:template.innerHTML})],{type:'text/html;charset=utf-8'})};
}
