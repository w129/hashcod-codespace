import { parseTraceBody } from './trace-markdown.mjs';
import { parseRepoLink } from './repo-card.mjs';
import { parseDiagram } from './hfm-diagram.mjs';

// Versioned, source-first JSON. The original document is authoritative and lossless.
// Blocks expose logical Markdown structure, not rendered HTML or executable code.
const FRONT_MATTER=/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
export function jsonFileName(name){
 return (String(name||'documento').split(/[\\/]/).pop().replace(/\.(md|markdown)$/i,'')||'documento')+'.json';
}
function nodes(tokens,depth=0){
 if(!Array.isArray(tokens))return [];
 if(depth>80)throw Error('El documento tiene demasiados niveles de anidación para exportar su estructura.');
 return tokens.filter(t=>t.type!=='space').map(t=>node(t,depth));
}
function node(t,depth){
 const result={type:t.type};
 if(t.type==='code'){
  const language=String(t.lang||'').trim();
  const text=String(t.text??'');
  if(language==='hashcod-diagram'){try{return {type:'diagram',...parseDiagram(text)};}catch{/* Preserve invalid input as source code. */}}
  if(language==='hashcod-repo'){const ref=parseRepoLink(text);if(ref)return {type:'repository',...ref};}
  if(language==='hashcod-trace'){
   const trace=parseTraceBody(text.replace(/\r\n?/g,'\n'));
   if(trace)return {type:'trace',...trace};
  }
  return {type:'code',language,text};
 }
 for(const key of ['text','depth','href','title','ordered','start','loose','task','checked','escaped']){
  const value=t[key];
  if(typeof value==='string'||typeof value==='boolean'||typeof value==='number'||value===null)result[key]=value;
 }
 if(Array.isArray(t.tokens))result.children=nodes(t.tokens,depth+1);
 if(Array.isArray(t.items))result.items=nodes(t.items,depth+1);
 if(t.type==='table'){
  const cell=c=>({text:String(c.text??''),children:nodes(c.tokens,depth+1)});
  result.align=Array.isArray(t.align)?t.align.slice():[];
  result.header=(t.header||[]).map(cell);
  result.rows=(t.rows||[]).map(row=>row.map(cell));
 }
 // Keep unknown syntax as source text rather than silently losing it.
 if(Object.keys(result).length===1&&typeof t.raw==='string')result.raw=t.raw;
 return result;
}
export function buildMarkdownJson({doc,name},lex){
 if(typeof doc!=='string')throw new TypeError('Se esperaba texto Markdown.');
 const filename=String(name||'documento.md').split(/[\\/]/).pop()||'documento.md';
 const fm=FRONT_MATTER.exec(doc);
 const body=fm?doc.slice(fm[0].length):doc;
 const blocks=nodes(lex(body));
 if(fm)blocks.unshift({type:'frontmatter',language:'yaml',text:fm[1]});
 return {version:1,filename,format:'markdown',source:doc,blocks};
}
export async function exportMarkdownJson({doc,name}){
 const {marked}=await import('marked');
 const data=buildMarkdownJson({doc,name},source=>marked.lexer(source,{gfm:true}));
 return {filename:jsonFileName(name),blob:new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json;charset=utf-8'})};
}
