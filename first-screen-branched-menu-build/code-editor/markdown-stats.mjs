import { parseTraceBody } from './trace-markdown.mjs';

// Count readable content, not Markdown syntax or code blocks.
// Marked's lexer handles nested lists, tables, references and both fence styles.
const FRONT_MATTER=/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const WORD=/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’\-\u2010\u2011][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;
const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',aacute:'á',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',ntilde:'ñ',uuml:'ü'};
let decoder;
function decodeEntities(value){
 return value.replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi,entity=>{
  if(typeof document!=='undefined'){
   // Only a single validated entity reaches the detached textarea, never arbitrary HTML.
   decoder ||= document.createElement('textarea');
   decoder.innerHTML=entity;return decoder.value===entity?' ':decoder.value;
  }
  const name=entity.slice(1,-1);
  if(name.startsWith('#')){
   const hex=/^#x/i.test(name),n=parseInt(name.slice(hex?2:1),hex?16:10);
   return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):' ';
  }
  return Object.prototype.hasOwnProperty.call(ENTITIES,name)?ENTITIES[name]:' ';
 });
}
function htmlText(raw){
 return decodeEntities(raw.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|template|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<[^>]+>/g,' '));
}
function tokensText(tokens,lex,allowTrace=true,depth=0){
 if(!Array.isArray(tokens)||depth>64)return '';
 const child=(list)=>tokensText(list,lex,allowTrace,depth+1);
 return tokens.map(t=>{
  switch(t.type){
   case 'code':{
    if(!allowTrace||String(t.lang||'').trim()!=='hashcod-trace')return '\n';
    const b=parseTraceBody(String(t.text||'').replace(/\r\n/g,'\n'));
    if(!b)return '\n';
    // Count author-entered title and description once, regardless of fold state.
    return '\n'+tokensText(lex(b.title+'\n\n'+b.description),lex,false,depth+1)+'\n';
   }
   case 'space':case 'hr':case 'def':case 'br':return '\n';
   case 'list':return '\n'+(t.items||[]).map(item=>child(item.tokens)).join('\n')+'\n';
   case 'table':return '\n'+[t.header||[],...(t.rows||[])].map(row=>row.map(cell=>child(cell.tokens)).join(' ')).join('\n')+'\n';
   case 'blockquote':return '\n'+child(t.tokens).replace(/^\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i,'')+'\n';
   case 'heading':case 'paragraph':return '\n'+(t.tokens?child(t.tokens):decodeEntities(String(t.text||'')))+'\n';
   case 'link':{
    // An explicitly written label counts, but an automatic URL is not prose.
    const label=String(t.text||'');
    if(/^(?:https?:\/\/|www\.)\S+$/i.test(label))return ' ';
    return t.tokens?child(t.tokens):decodeEntities(label);
   }
   case 'image':return ' '+decodeEntities(String(t.text||''))+' ';
   case 'codespan':return decodeEntities(String(t.text||''));
   case 'html':return t.block?'\n'+htmlText(String(t.text||t.raw||''))+'\n':'';
   default:return t.tokens?child(t.tokens):decodeEntities(String(t.text||''));
  }
 }).join('');
}
export function markdownStats(doc,lex){
 const source=String(doc??'').replace(FRONT_MATTER,'');
 const text=tokensText(lex(source),lex);
 const words=(text.match(WORD)||[]).length;
 const seconds=Math.ceil(words*60/200);
 const reading=seconds===0?'0 min':seconds<60?seconds+' s':Math.ceil(words/200)+' min';
 return {words,seconds,reading,label:words+' '+(words===1?'palabra':'palabras')+' · '+reading+' de lectura'};
}
