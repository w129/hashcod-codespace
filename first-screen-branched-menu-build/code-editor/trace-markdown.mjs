// A portable Markdown fenced block; no executable HTML or external assets.
export const TRACE_ICONS = {
 pencil:['Lápiz','M4 20l4-1L21 6l-4-4L4 15l-1 5ZM14 5l5 5'],
 search:['Buscar','M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6'],
 terminal:['Terminal','M3 5l7 7-7 7m10 0h8'],
 code:['Código','m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18'],
 folder:['Carpeta','M3 5h6l2 3h10v12H3Z'],
 file:['Archivo','M5 3h9l5 5v13H5Zm9 0v6h5'],
 database:['Base de datos','M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0Zm0 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0'],
 shield:['Escudo','m12 2 9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6Z'],
 lock:['Candado','M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3'],
 key:['Llave','M8 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm4 8 9 9m-4-4 3-3'],
 check:['Correcto','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM7 12l3 3 7-7'],
 alert:['Alerta','M12 3 22 21H2Zm0 6v5m0 3v1'],
 bug:['Error','M8 8 5 4m11 4 3-4M6 10h12v6a6 6 0 0 1-12 0Zm6 0v12M2 12h4m12 0h4M2 18h4m12 0h4'],
 zap:['Rayo','m13 2-9 12h7l-1 8 10-12h-8Z'],
 globe:['Globo','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20'],
 server:['Servidor','M3 3h18v7H3Zm0 11h18v7H3ZM6 6h1m-1 11h1'],
 branch:['Rama Git','M6 4a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm12 2a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM6 16a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM6 8v8m0-2c8 0 12-1 12-4'],
 package:['Paquete','m12 2 10 5v10l-10 5-10-5V7Zm0 10 10-5M12 12 2 7m10 5v10M7 4l10 5'],
 cpu:['Procesador','M6 6h12v12H6Zm3 3h6v6H9ZM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4'],
 settings:['Ajustes','M4 7h16M4 17h16M9 4v6m6 4v6'],
 book:['Libro','M3 4h8l1 2 1-2h8v16h-8l-1 2-1-2H3Zm9 2v14'],
 rocket:['Cohete','M5 15 9 6l12-3-3 12-9 4Zm4 4-5 2 1-6m10-6h2m-6 10 3 3 3-6'],
 layers:['Capas','m12 3 10 5-10 5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5'],
 circle:['Círculo','M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18'],
 heart:['Corazón','M12 21 3 12C-2 4 7 0 12 7c5-7 14-3 9 5Z'],
 flag:['Bandera','M5 22V3h14l-3 5 3 5H5'],
 star:['Estrella','m12 2 3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1Z'],
 clock:['Tiempo','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 4v6l4 2'],
 link:['Enlace','m9 15 6-6M7 17l-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m7-1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0'],
 user:['Usuario','M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM4 21v-3a8 8 0 0 1 16 0v3'],
 };
export const TRACE_COLORS = {default:['Predeterminado','#a3a3a3'],gray:['Gris','#71717a'],red:['Rojo','#ef4444'],orange:['Naranja','#f97316'],yellow:['Amarillo','#eab308'],green:['Verde','#22c55e'],cyan:['Cian','#06b6d4'],blue:['Azul','#3b82f6'],purple:['Morado','#a855f7'],pink:['Rosa','#ec4899']};
export const TRACE_LANGUAGES=['text','typescript','javascript','python','bash','json','html','css','sql','c','cpp','java','rust','go','php','yaml','markdown','diff'];
export const TRACE_STATES=['normal','running','success','error'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const str=(s,n)=>typeof s==='string'?s.slice(0,n):'';
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id);
const separator='---code---';
export function normalizeMdTrace(b={}) {
 return {id:validId(b.id)?b.id:'trace',icon:own(TRACE_ICONS,b.icon)?b.icon:'pencil',color:own(TRACE_COLORS,b.color)?b.color:'default',status:TRACE_STATES.includes(b.status)?b.status:'normal',language:TRACE_LANGUAGES.includes(b.language)?b.language:'text',diff:b.diff===true,open:b.open!==false,title:str(b.title,240).replace(/[\r\n]/g,' '),description:str(b.description,4000).replace(/\r\n?/g,'\n'),code:str(b.code,16000).replace(/\r\n?/g,'\n')};
}
export function parseTraceBody(body) {
 const nl=body.indexOf('\n'); if(nl<0)return null;
 let meta;try{meta=JSON.parse(body.slice(0,nl));}catch{return null;}
 if(!meta||!validId(meta.id))return null;
 const lines=body.slice(nl+1).split('\n');
 const title=lines.shift()||'';
 const cut=lines.indexOf(separator);
 if(cut<0)return null;
 const description=lines.slice(0,cut).map(l=>l==='\\'+separator?separator:l.startsWith('\\\\')?l.slice(1):l).join('\n');
 return normalizeMdTrace({...meta,title,description,code:lines.slice(cut+1).join('\n')});
}
export function serializeMdTrace(value) {
 const {title,description,code,...meta}=normalizeMdTrace(value);
 const escaped=description?description.split('\n').map(l=>l===separator||l.startsWith('\\')?'\\'+l:l).join('\n')+'\n':'';
 const body=JSON.stringify(meta)+'\n'+title+'\n'+escaped+separator+'\n'+code;
 let n=3;for(const m of body.matchAll(/~+/g))n=Math.max(n,m[0].length+1);
 const fence='~'.repeat(n);
 return fence+'hashcod-trace\n'+body+'\n'+fence;
}
export function findMdTraces(doc) {
 const rows=doc.match(/[^\n]*\n|[^\n]+$/g)||[];let pos=0,fence=null;const result=[];
 for(const row of rows){
 const line=row.replace(/\r?\n$/,'');const from=pos;pos+=row.length;
 if(fence){const m=/^ {0,3}([~`]{3,})[ \t]*$/.exec(line);
 if(m&&m[1][0]===fence.char&&m[1].length>=fence.len&&[...m[1]].every(c=>c===fence.char)){
 if(fence.trace){const body=doc.slice(fence.body,from).replace(/\r?\n$/,'').replace(/\r\n/g,'\n');const block=parseTraceBody(body);if(block)result.push({block,from:fence.from,to:from+line.length});}fence=null;}continue;}
 const m=/^ {0,3}(~{3,}|`{3,})(.*)$/.exec(line);
 if(m)fence={char:m[1][0],len:m[1].length,trace:m[2].trim()==='hashcod-trace',body:pos,from};
 }
 return result;
}
export function editMdTrace(doc,id,patch){
 const matches=findMdTraces(doc).filter(x=>x.block.id===id);
 if(matches.length!==1)return null;
 const {block,from,to}=matches[0];return {from,to,insert:serializeMdTrace({...block,...patch,id})};
}
export function legacyTraceMarkdown(blocks){
 return (Array.isArray(blocks)?blocks:[]).map(b=>serializeMdTrace({...b,icon:({edit:'pencil',search:'search',terminal:'terminal'})[b.kind]||'pencil'})).join('\n\n');
}
