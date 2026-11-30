import { LANGUAGE_ICONS, codeLanguage } from './language-icons.mjs';
const NS='http://www.w3.org/2000/svg';

// Decorate after sanitization, using only local, fixed SVG paths.
// The header is outside <pre> so copying or reading code retains the exact source.
export function decorateCodeBlocks(root){
 for(const code of root.querySelectorAll('pre > code')){
  const lang=Array.from(code.classList).map(c=>c.startsWith('language-')?codeLanguage(c.slice(9)):null).find(Boolean);
  if(!lang)continue;
  const pre=code.parentElement;
  if(pre.parentElement?.classList.contains('hce-language-block'))continue;
  const icon=LANGUAGE_ICONS[lang];
  const wrap=document.createElement('div');wrap.className='hce-language-block';
  const head=document.createElement('div');head.className='hce-language-head';
  head.setAttribute('aria-label','Código '+icon.label);
  const svg=document.createElementNS(NS,'svg');
  for(const [key,value] of Object.entries({viewBox:icon.viewBox,width:'29',height:'15',fill:'currentColor','aria-hidden':'true',focusable:'false'}))svg.setAttribute(key,value);
  for(const d of icon.paths){const path=document.createElementNS(NS,'path');path.setAttribute('d',d);path.setAttribute('fill-rule','evenodd');svg.append(path);}
  head.append(svg);
  pre.replaceWith(wrap);wrap.append(head,pre);
 }
}
