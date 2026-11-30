import { TRACE_ICONS, parseTraceBody } from './trace-markdown.mjs';
const NS='http://www.w3.org/2000/svg';
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
function glyph(icon){const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('width','17');s.setAttribute('height','17');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.7');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.setAttribute('aria-hidden','true');const p=document.createElementNS(NS,'path');p.setAttribute('d',TRACE_ICONS[icon][1]);s.append(p);return s;}
function chevron(){const s=document.createElementNS(NS,'svg');s.setAttribute('class','hmt-caret');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('width','14');s.setAttribute('height','14');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','2');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.setAttribute('aria-hidden','true');const p=document.createElementNS(NS,'path');p.setAttribute('d','m9 18 6-6-6-6');s.append(p);return s;}
function button(cls,label,action,id){const b=el('button',cls);b.type='button';b.title=label;b.setAttribute('aria-label',label);b.dataset.traceAction=action;b.dataset.traceId=id;return b;}
function highlight(line,target){
 const pattern=/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$|\b(?:export|const|let|var|function|return|import|from|class|def|if|else|async|await|public|static|new|true|false|null)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*:))/g;
 let end=0;for(const m of line.matchAll(pattern)){target.append(document.createTextNode(line.slice(end,m.index)));const v=m[0];target.append(el('span',/^["']/.test(v)?'hmt-str':v.startsWith('//')?'hmt-comment':/^\d/.test(v)?'hmt-num':/^(export|const|let|var|function|return|import|from|class|def|if|else|async|await|public|static|new|true|false|null)$/.test(v)?'hmt-key':'hmt-prop',v));end=m.index+v.length;}target.append(document.createTextNode(line.slice(end)||(!line?' ':'')));
}
// Build from sanitized fenced code only, with fixed SVG paths and text nodes.
export function renderTraceBlocks(box,mdParser,sanitize,{readOnly=false}={}){
 for(const c of [...box.querySelectorAll('pre > code.language-hashcod-trace')]){
  const b=parseTraceBody(c.textContent.replace(/\n$/,''));if(!b)continue;
  const row=el('div','hmt-row hmt-color-'+b.color+' hmt-status-'+b.status);row.dataset.traceBlock=b.id;
  const head=el('div','hmt-head');
  const icon=readOnly?el('span','hmt-icon'):button('hmt-icon','Cambiar icono y color','icon',b.id);icon.append(glyph(b.icon));head.append(icon);
  const toggle=button('hmt-toggle',b.open?'Contraer bloque Trace':'Expandir bloque Trace','toggle',b.id);toggle.setAttribute('aria-expanded',String(b.open));
  const title=el('span','hmt-title');title.innerHTML=sanitize(mdParser.parseInline(b.title||'Nuevo bloque Trace'),{ALLOWED_TAGS:['strong','em','del','code','mark'],ALLOWED_ATTR:[]});toggle.append(title);
  const desc=el('span','hmt-desc');desc.innerHTML=sanitize(mdParser.parseInline(b.description.split('\n')[0]),{ALLOWED_TAGS:['strong','em','del','code','mark'],ALLOWED_ATTR:[]});if(b.description)toggle.append(desc);
  if(b.code||b.description.includes('\n')){toggle.append(chevron());}head.append(toggle);
  if(!readOnly){const edit=button('hmt-edit','Editar contenido Trace','edit',b.id);edit.append(glyph('pencil'));head.append(edit);}row.append(head);
  if((b.open||readOnly)&&b.code){
   const body=el('div','hmt-body');if(readOnly&&!b.open)body.hidden=true;const pre=el('pre','hmt-code');const code=el('code');code.setAttribute('aria-label','Código '+b.language);if(['python','java','c'].includes(b.language))code.classList.add('language-'+b.language);
   for(const line of b.code.split('\n')){
    const type=b.diff&&line.startsWith('+')&&!line.startsWith('+++')?'added':b.diff&&line.startsWith('-')&&!line.startsWith('---')?'removed':b.status==='error'&&/\berror\b/i.test(line)?'error':'';
    const item=el('span','hmt-line'+(type?' is-'+type:''));if(['bash','text','diff'].includes(b.language))item.textContent=line||' ';else highlight(line,item);code.append(item);
   }pre.append(code);body.append(pre);row.append(body);
  }
  if((b.open||readOnly)&&b.description.includes('\n')){
   const more=el('div','hmt-more');if(readOnly&&!b.open)more.hidden=true;more.innerHTML=sanitize(mdParser.parse(b.description.split('\n').slice(1).join('\n')),{ALLOWED_TAGS:['p','strong','em','del','code','mark','ul','ol','li','br','blockquote','pre'],ALLOWED_ATTR:[]});row.append(more);
  }
  c.parentElement.replaceWith(row);
 }
}
