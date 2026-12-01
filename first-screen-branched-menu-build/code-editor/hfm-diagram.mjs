// HFM native graph directive. Compatible with the node-link JSON exported by Graphify.
// Independent implementation; see docs/CODE_EDITOR.md for upstream design references.
export const DIAGRAM_EXAMPLE=JSON.stringify({title:'Diagrama',directed:true,nodes:[{id:'a',label:'Inicio'},{id:'b',label:'Proceso'},{id:'c',label:'Resultado'}],links:[{source:'a',target:'b',relation:'inicia'},{source:'b',target:'c',relation:'genera'}]},null,2);
const MAX_NODES=48, MAX_LINKS=120;
function requireValue(ok,message){if(!ok)throw Error(message);}
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
function idOf(v){return typeof v==='string'||Number.isSafeInteger(v)?String(v):'';}
// Compact source syntax is an alternative to Graphify JSON; both use the same graph model.
export const DIAGRAM_SOURCE='node inicio "Inicio" start\nnode proceso "Validación"\nnode fin "Resultado" end\n\ninicio -> proceso\nproceso -> fin';
const sourceShapes=new Set(['step','start','end','decision']);
const quoted='"(?:[^"\\\\\\r\\n]|\\\\.)*"';
const ident='[A-Za-z_][A-Za-z0-9_.-]{0,63}';
const nodeLine=new RegExp('^node\\s+('+ident+')\\s+('+quoted+')(?:\\s+(step|start|end|decision))?
 requireValue(typeof source==='string'&&source.length<=262144&&new TextEncoder().encode(source).length<=262144,'El diagrama supera 256 KiB de texto.');
 let raw;if(source.trim().startsWith('{')){try{raw=JSON.parse(source);}catch{throw Error('JSON inválido. Revisa comas, comillas y llaves.');}}else raw=parseSource(source);
 requireValue(raw&&Array.isArray(raw.nodes)&&Array.isArray(raw.links??raw.edges),'Define las listas nodes y links (o edges).');
 const links=raw.links??raw.edges;
 requireValue(raw.nodes.length>0&&raw.nodes.length<=MAX_NODES,'El diagrama admite de 1 a 48 nodos.');
 requireValue(links.length<=MAX_LINKS,'El diagrama admite hasta 120 conexiones.');
 const ids=new Set();
 const nodes=raw.nodes.map((n,i)=>{
  requireValue(n&&typeof n==='object','Nodo inválido.');
  const id=idOf(n.id);requireValue(id.length>0&&id.length<=160&&!ids.has(id),'Identificador vacío, largo o duplicado: nodo '+(i+1));ids.add(id);
  return {id,label:clean(n.label,100)||id.slice(0,100),detail:clean(n.detail,80),community:clean(n.community_name,60)||idOf(n.community).slice(0,60),accent:n.accent===true,shape:sourceShapes.has(n.shape)?n.shape:'step'};
 });
 const edges=links.map((e,i)=>{
  requireValue(e&&typeof e==='object','Conexión inválida.');
  const source=idOf(e.source),target=idOf(e.target);
  requireValue(ids.has(source)&&ids.has(target),'Conexión '+(i+1)+' apunta a un nodo inexistente.');
  return {source,target,relation:clean(e.relation??e.label,64),confidence:clean(e.confidence,30)};
 });
 return {title:clean(raw.title,100)||'Diagrama',directed:raw.directed!==false,nodes,links:edges};
}
// Assign breadth-first layers from roots, then cover disconnected/cyclic components.
// Chunk wide layers into rows to preserve legible node sizes in the editor.
export function layoutDiagram(graph){
 const ids=graph.nodes.map(n=>n.id),out=new Map(ids.map(id=>[id,[]])),degree=new Map(ids.map(id=>[id,0]));
 for(const e of graph.links){if(e.source===e.target)continue;out.get(e.source).push(e.target);degree.set(e.target,degree.get(e.target)+1);if(!graph.directed)out.get(e.target).push(e.source);}
 const rank=new Map(),layers=[];
 const visit=(seeds,start)=>{const queue=[];for(const id of seeds){if(rank.has(id))continue;rank.set(id,start);queue.push(id);}for(let i=0;i<queue.length;i++){const id=queue[i],r=rank.get(id);(layers[r]??=[]).push(id);for(const next of out.get(id)){if(!rank.has(next)){rank.set(next,r+1);queue.push(next);}}}};
 visit(ids.filter(id=>degree.get(id)===0),0);
 for(const id of ids)if(!rank.has(id))visit([id],layers.length);
 const rows=[];for(const layer of layers){if(!layer)continue;for(let i=0;i<layer.length;i+=3)rows.push(layer.slice(i,i+3));}
 const width=720,nodeWidth=192,nodeHeight=66,gap=32,stepY=116,positions=new Map();
 rows.forEach((row,i)=>{const left=(width-row.length*nodeWidth-(row.length-1)*gap)/2;row.forEach((id,j)=>positions.set(id,{x:left+j*(nodeWidth+gap),y:25+i*stepY,w:nodeWidth,h:nodeHeight,shape:graph.nodes.find(n=>n.id===id).shape}));});
 return {width,height:Math.max(116,rows.length*stepY),positions};
}
const NS='http://www.w3.org/2000/svg';
function svgEl(tag,attrs={},label){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label!==undefined)n.textContent=label;return n;}
function element(tag,cls,label){const n=document.createElement(tag);n.className=cls;if(label!==undefined)n.textContent=label;return n;}
function clip(a,b){const cx=a.x+a.w/2,cy=a.y+a.h/2,dx=b.x+b.w/2-cx,dy=b.y+b.h/2-cy;const xx=Math.abs(dx)/(a.w/2),yy=Math.abs(dy)/(a.h/2);const t=1/(a.shape==='decision'?xx+yy:Math.max(xx,yy));return {x:cx+dx*t,y:cy+dy*t};}
function wrapLabel(value,max=23){const chars=Array.from(value);const lines=[];while(chars.length&&lines.length<3){let s=chars.splice(0,max).join('');if(chars.length&&lines.length===2)s=s.slice(0,-1)+'…';lines.push(s);}return lines;}
export function makeDiagram(graph){
 const fig=element('figure','hce-diagram'),head=element('figcaption','hce-diagram-head');
 head.append(element('strong','hce-diagram-title',graph.title),element('span','hce-diagram-meta',graph.nodes.length+' nodos · '+graph.links.length+' conexiones'));fig.append(head);
 const viewport=element('div','hce-diagram-canvas');
 const {width,height,positions}=layoutDiagram(graph);
 const svg=svgEl('svg',{viewBox:'0 0 '+width+' '+height,width,height,role:'img','aria-label':graph.title,class:'hce-diagram-svg'});
 svg.append(svgEl('title',{},graph.title));
 svg.append(svgEl('desc',{},graph.nodes.map(n=>n.id+': '+n.label).join('; ')+'. '+graph.links.map(e=>e.source+' → '+e.target+(e.relation?' ('+e.relation+')':'')).join('; ')));
 // Draw relations before nodes. All user-provided data becomes text, never markup.
 for(const e of graph.links){
  const a=positions.get(e.source),b=positions.get(e.target);
  const group=svgEl('g',{class:'hce-diagram-edge'});
  group.append(svgEl('title',{},e.source+' → '+e.target+(e.relation?' · '+e.relation:'')+(e.confidence?' · '+e.confidence:'')));
  let start,end,mid;
  if(e.source===e.target){
   start={x:a.x+a.w-36,y:a.y};end={x:a.x+a.w-8,y:a.y};mid={x:a.x+a.w-22,y:a.y-12};
   group.append(svgEl('path',{d:'M '+start.x+' '+start.y+' C '+start.x+' '+(a.y-22)+' '+(end.x+20)+' '+(a.y-22)+' '+end.x+' '+end.y,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }else{
   start=clip(a,b);end=clip(b,a);mid={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
   group.append(svgEl('line',{x1:start.x,y1:start.y,x2:end.x,y2:end.y,stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }
  if(graph.directed){const theta=e.source===e.target?Math.PI/2:Math.atan2(end.y-start.y,end.x-start.x),len=8;const x1=end.x-len*Math.cos(theta-.48),y1=end.y-len*Math.sin(theta-.48),x2=end.x-len*Math.cos(theta+.48),y2=end.y-len*Math.sin(theta+.48);group.append(svgEl('path',{d:'M '+x1+' '+y1+' L '+end.x+' '+end.y+' L '+x2+' '+y2,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round'}));}
  if(e.relation&&graph.links.length<=20&&e.source!==e.target)group.append(svgEl('text',{x:mid.x,y:mid.y-5,'text-anchor':'middle','font-size':11,fill:'#52525b',class:'hce-diagram-edge-label'},e.relation.slice(0,23)));
  svg.append(group);
 }
 for(const n of graph.nodes){
  const p=positions.get(n.id),g=svgEl('g',{class:'hce-diagram-node'+(n.accent?' is-accent':'')});
  g.append(svgEl('title',{},[n.label,n.detail,n.community].filter(Boolean).join(' · ')));
  const style={class:'hce-diagram-shape',fill:'#fafafa',stroke:'#71717a','stroke-width':n.accent?2:1.2};
  if(n.shape==='decision')g.append(svgEl('polygon',{...style,points:[[p.x+p.w/2,p.y],[p.x+p.w,p.y+p.h/2],[p.x+p.w/2,p.y+p.h],[p.x,p.y+p.h/2]].map(v=>v.join(',')).join(' ')}));
  else g.append(svgEl('rect',{...style,x:p.x,y:p.y,width:p.w,height:p.h,rx:n.shape==='step'?7:28}));
  const lines=wrapLabel(n.label,n.shape==='decision'?12:23),first=p.y+p.h/2-(lines.length-1)*7+(n.detail||n.community?-4:4);
  lines.forEach((line,i)=>g.append(svgEl('text',{x:p.x+p.w/2,y:first+i*14,'text-anchor':'middle','font-size':n.shape==='decision'?10:12,'font-weight':600,fill:'#18181b',class:'hce-diagram-label'},line)));
  if(lines.length<3&&(n.detail||n.community))g.append(svgEl('text',{x:p.x+p.w/2,y:p.y+p.h-9,'text-anchor':'middle','font-size':10,fill:'#52525b',class:'hce-diagram-detail'},(n.detail||n.community).slice(0,27)));
  svg.append(g);
 }
 viewport.append(svg);fig.append(viewport);
 if(graph.links.some(e=>e.confidence==='INFERRED'))fig.append(element('div','hce-diagram-legend','Línea discontinua: relación inferida'));
 return fig;
}
export function decorateDiagrams(root){
 const blocks=[...root.querySelectorAll('pre > code.language-hashcod-diagram')];
 for(const [index,code] of blocks.entries()){
  try{if(index>=24)throw Error('Máximo de 24 diagramas renderizados por documento.');code.parentElement.replaceWith(makeDiagram(parseDiagram(code.textContent)));}
  catch(error){const panel=element('div','hce-diagram hce-diagram-error','Diagrama: '+error.message);panel.setAttribute('role','status');code.parentElement.before(panel);}
 }
}
);
const edgeLine=new RegExp('^('+ident+')\\s*->\\s*('+ident+')(?:\\s+('+quoted+'))?
 requireValue(typeof source==='string'&&source.length<=262144&&new TextEncoder().encode(source).length<=262144,'El diagrama supera 256 KiB de texto.');
 let raw;try{raw=JSON.parse(source);}catch{throw Error('JSON inválido. Revisa comas, comillas y llaves.');}
 requireValue(raw&&Array.isArray(raw.nodes)&&Array.isArray(raw.links??raw.edges),'Define las listas nodes y links (o edges).');
 const links=raw.links??raw.edges;
 requireValue(raw.nodes.length>0&&raw.nodes.length<=MAX_NODES,'El diagrama admite de 1 a 48 nodos.');
 requireValue(links.length<=MAX_LINKS,'El diagrama admite hasta 120 conexiones.');
 const ids=new Set();
 const nodes=raw.nodes.map((n,i)=>{
  requireValue(n&&typeof n==='object','Nodo inválido.');
  const id=idOf(n.id);requireValue(id.length>0&&id.length<=160&&!ids.has(id),'Identificador vacío, largo o duplicado: nodo '+(i+1));ids.add(id);
  return {id,label:clean(n.label,100)||id.slice(0,100),detail:clean(n.detail,80),community:clean(n.community_name,60)||idOf(n.community).slice(0,60),accent:n.accent===true};
 });
 const edges=links.map((e,i)=>{
  requireValue(e&&typeof e==='object','Conexión inválida.');
  const source=idOf(e.source),target=idOf(e.target);
  requireValue(ids.has(source)&&ids.has(target),'Conexión '+(i+1)+' apunta a un nodo inexistente.');
  return {source,target,relation:clean(e.relation??e.label,64),confidence:clean(e.confidence,30)};
 });
 return {title:clean(raw.title,100)||'Diagrama',directed:raw.directed!==false,nodes,links:edges};
}
// Assign breadth-first layers from roots, then cover disconnected/cyclic components.
// Chunk wide layers into rows to preserve legible node sizes in the editor.
export function layoutDiagram(graph){
 const ids=graph.nodes.map(n=>n.id),out=new Map(ids.map(id=>[id,[]])),degree=new Map(ids.map(id=>[id,0]));
 for(const e of graph.links){if(e.source===e.target)continue;out.get(e.source).push(e.target);degree.set(e.target,degree.get(e.target)+1);if(!graph.directed)out.get(e.target).push(e.source);}
 const rank=new Map(),layers=[];
 const visit=(seeds,start)=>{const queue=[];for(const id of seeds){if(rank.has(id))continue;rank.set(id,start);queue.push(id);}for(let i=0;i<queue.length;i++){const id=queue[i],r=rank.get(id);(layers[r]??=[]).push(id);for(const next of out.get(id)){if(!rank.has(next)){rank.set(next,r+1);queue.push(next);}}}};
 visit(ids.filter(id=>degree.get(id)===0),0);
 for(const id of ids)if(!rank.has(id))visit([id],layers.length);
 const rows=[];for(const layer of layers){if(!layer)continue;for(let i=0;i<layer.length;i+=3)rows.push(layer.slice(i,i+3));}
 const width=720,nodeWidth=192,nodeHeight=66,gap=32,stepY=116,positions=new Map();
 rows.forEach((row,i)=>{const left=(width-row.length*nodeWidth-(row.length-1)*gap)/2;row.forEach((id,j)=>positions.set(id,{x:left+j*(nodeWidth+gap),y:25+i*stepY,w:nodeWidth,h:nodeHeight}));});
 return {width,height:Math.max(116,rows.length*stepY),positions};
}
const NS='http://www.w3.org/2000/svg';
function svgEl(tag,attrs={},label){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label!==undefined)n.textContent=label;return n;}
function element(tag,cls,label){const n=document.createElement(tag);n.className=cls;if(label!==undefined)n.textContent=label;return n;}
function clip(a,b){const cx=a.x+a.w/2,cy=a.y+a.h/2,dx=b.x+b.w/2-cx,dy=b.y+b.h/2-cy;const t=1/Math.max(Math.abs(dx)/(a.w/2),Math.abs(dy)/(a.h/2));return {x:cx+dx*t,y:cy+dy*t};}
function wrapLabel(value,max=23){const chars=Array.from(value);const lines=[];while(chars.length&&lines.length<3){let s=chars.splice(0,max).join('');if(chars.length&&lines.length===2)s=s.slice(0,-1)+'…';lines.push(s);}return lines;}
export function makeDiagram(graph){
 const fig=element('figure','hce-diagram'),head=element('figcaption','hce-diagram-head');
 head.append(element('strong','hce-diagram-title',graph.title),element('span','hce-diagram-meta',graph.nodes.length+' nodos · '+graph.links.length+' conexiones'));fig.append(head);
 const viewport=element('div','hce-diagram-canvas');
 const {width,height,positions}=layoutDiagram(graph);
 const svg=svgEl('svg',{viewBox:'0 0 '+width+' '+height,width,height,role:'img','aria-label':graph.title,class:'hce-diagram-svg'});
 svg.append(svgEl('title',{},graph.title));
 svg.append(svgEl('desc',{},graph.nodes.map(n=>n.id+': '+n.label).join('; ')+'. '+graph.links.map(e=>e.source+' → '+e.target+(e.relation?' ('+e.relation+')':'')).join('; ')));
 // Draw relations before nodes. All user-provided data becomes text, never markup.
 for(const e of graph.links){
  const a=positions.get(e.source),b=positions.get(e.target);
  const group=svgEl('g',{class:'hce-diagram-edge'});
  group.append(svgEl('title',{},e.source+' → '+e.target+(e.relation?' · '+e.relation:'')+(e.confidence?' · '+e.confidence:'')));
  let start,end,mid;
  if(e.source===e.target){
   start={x:a.x+a.w-36,y:a.y};end={x:a.x+a.w-8,y:a.y};mid={x:a.x+a.w-22,y:a.y-12};
   group.append(svgEl('path',{d:'M '+start.x+' '+start.y+' C '+start.x+' '+(a.y-22)+' '+(end.x+20)+' '+(a.y-22)+' '+end.x+' '+end.y,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }else{
   start=clip(a,b);end=clip(b,a);mid={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
   group.append(svgEl('line',{x1:start.x,y1:start.y,x2:end.x,y2:end.y,stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }
  if(graph.directed){const theta=e.source===e.target?Math.PI/2:Math.atan2(end.y-start.y,end.x-start.x),len=8;const x1=end.x-len*Math.cos(theta-.48),y1=end.y-len*Math.sin(theta-.48),x2=end.x-len*Math.cos(theta+.48),y2=end.y-len*Math.sin(theta+.48);group.append(svgEl('path',{d:'M '+x1+' '+y1+' L '+end.x+' '+end.y+' L '+x2+' '+y2,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round'}));}
  if(e.relation&&graph.links.length<=20&&e.source!==e.target)group.append(svgEl('text',{x:mid.x,y:mid.y-5,'text-anchor':'middle','font-size':11,fill:'#52525b',class:'hce-diagram-edge-label'},e.relation.slice(0,23)));
  svg.append(group);
 }
 for(const n of graph.nodes){
  const p=positions.get(n.id),g=svgEl('g',{class:'hce-diagram-node'+(n.accent?' is-accent':'')});
  g.append(svgEl('title',{},[n.label,n.detail,n.community].filter(Boolean).join(' · ')));
  g.append(svgEl('rect',{x:p.x,y:p.y,width:p.w,height:p.h,rx:7,fill:'#fafafa',stroke:'#71717a','stroke-width':n.accent?2:1.2}));
  const lines=wrapLabel(n.label),first=p.y+p.h/2-(lines.length-1)*7+(n.detail||n.community?-4:4);
  lines.forEach((line,i)=>g.append(svgEl('text',{x:p.x+p.w/2,y:first+i*14,'text-anchor':'middle','font-size':12,'font-weight':600,fill:'#18181b',class:'hce-diagram-label'},line)));
  if(lines.length<3&&(n.detail||n.community))g.append(svgEl('text',{x:p.x+p.w/2,y:p.y+p.h-9,'text-anchor':'middle','font-size':10,fill:'#52525b',class:'hce-diagram-detail'},(n.detail||n.community).slice(0,27)));
  svg.append(g);
 }
 viewport.append(svg);fig.append(viewport);
 if(graph.links.some(e=>e.confidence==='INFERRED'))fig.append(element('div','hce-diagram-legend','Línea discontinua: relación inferida'));
 return fig;
}
export function decorateDiagrams(root){
 const blocks=[...root.querySelectorAll('pre > code.language-hashcod-diagram')];
 for(const [index,code] of blocks.entries()){
  try{if(index>=24)throw Error('Máximo de 24 diagramas renderizados por documento.');code.parentElement.replaceWith(makeDiagram(parseDiagram(code.textContent)));}
  catch(error){const panel=element('div','hce-diagram hce-diagram-error','Diagrama: '+error.message);panel.setAttribute('role','status');code.parentElement.before(panel);}
 }
}
);
function parseSource(body){
 const nodes=[],links=[];let title='Diagrama';
 for(const [i,raw] of body.split(/\r?\n/).entries()){
  const line=raw.trim();if(!line||line.startsWith('#'))continue;
  const n=nodeLine.exec(line),e=edgeLine.exec(line),t=/^title\s+(".*")$/.exec(line);
  try{
   if(n)nodes.push({id:n[1],label:JSON.parse(n[2]),shape:n[3]||'step'});
   else if(e)links.push({source:e[1],target:e[2],relation:e[3]?JSON.parse(e[3]):''});
   else if(t)title=JSON.parse(t[1]);
   else throw Error('usa node ID "Texto" o ID -> ID "Relación".');
  }catch(error){throw Error('Línea '+(i+1)+': '+error.message);}
  requireValue(nodes.length<=MAX_NODES&&links.length<=MAX_LINKS,'Demasiados nodos o conexiones.');
 }
 return {title,directed:true,nodes,links};
}

export function parseDiagram(source){
 requireValue(typeof source==='string'&&source.length<=262144&&new TextEncoder().encode(source).length<=262144,'El diagrama supera 256 KiB de texto.');
 let raw;try{raw=JSON.parse(source);}catch{throw Error('JSON inválido. Revisa comas, comillas y llaves.');}
 requireValue(raw&&Array.isArray(raw.nodes)&&Array.isArray(raw.links??raw.edges),'Define las listas nodes y links (o edges).');
 const links=raw.links??raw.edges;
 requireValue(raw.nodes.length>0&&raw.nodes.length<=MAX_NODES,'El diagrama admite de 1 a 48 nodos.');
 requireValue(links.length<=MAX_LINKS,'El diagrama admite hasta 120 conexiones.');
 const ids=new Set();
 const nodes=raw.nodes.map((n,i)=>{
  requireValue(n&&typeof n==='object','Nodo inválido.');
  const id=idOf(n.id);requireValue(id.length>0&&id.length<=160&&!ids.has(id),'Identificador vacío, largo o duplicado: nodo '+(i+1));ids.add(id);
  return {id,label:clean(n.label,100)||id.slice(0,100),detail:clean(n.detail,80),community:clean(n.community_name,60)||idOf(n.community).slice(0,60),accent:n.accent===true};
 });
 const edges=links.map((e,i)=>{
  requireValue(e&&typeof e==='object','Conexión inválida.');
  const source=idOf(e.source),target=idOf(e.target);
  requireValue(ids.has(source)&&ids.has(target),'Conexión '+(i+1)+' apunta a un nodo inexistente.');
  return {source,target,relation:clean(e.relation??e.label,64),confidence:clean(e.confidence,30)};
 });
 return {title:clean(raw.title,100)||'Diagrama',directed:raw.directed!==false,nodes,links:edges};
}
// Assign breadth-first layers from roots, then cover disconnected/cyclic components.
// Chunk wide layers into rows to preserve legible node sizes in the editor.
export function layoutDiagram(graph){
 const ids=graph.nodes.map(n=>n.id),out=new Map(ids.map(id=>[id,[]])),degree=new Map(ids.map(id=>[id,0]));
 for(const e of graph.links){if(e.source===e.target)continue;out.get(e.source).push(e.target);degree.set(e.target,degree.get(e.target)+1);if(!graph.directed)out.get(e.target).push(e.source);}
 const rank=new Map(),layers=[];
 const visit=(seeds,start)=>{const queue=[];for(const id of seeds){if(rank.has(id))continue;rank.set(id,start);queue.push(id);}for(let i=0;i<queue.length;i++){const id=queue[i],r=rank.get(id);(layers[r]??=[]).push(id);for(const next of out.get(id)){if(!rank.has(next)){rank.set(next,r+1);queue.push(next);}}}};
 visit(ids.filter(id=>degree.get(id)===0),0);
 for(const id of ids)if(!rank.has(id))visit([id],layers.length);
 const rows=[];for(const layer of layers){if(!layer)continue;for(let i=0;i<layer.length;i+=3)rows.push(layer.slice(i,i+3));}
 const width=720,nodeWidth=192,nodeHeight=66,gap=32,stepY=116,positions=new Map();
 rows.forEach((row,i)=>{const left=(width-row.length*nodeWidth-(row.length-1)*gap)/2;row.forEach((id,j)=>positions.set(id,{x:left+j*(nodeWidth+gap),y:25+i*stepY,w:nodeWidth,h:nodeHeight}));});
 return {width,height:Math.max(116,rows.length*stepY),positions};
}
const NS='http://www.w3.org/2000/svg';
function svgEl(tag,attrs={},label){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label!==undefined)n.textContent=label;return n;}
function element(tag,cls,label){const n=document.createElement(tag);n.className=cls;if(label!==undefined)n.textContent=label;return n;}
function clip(a,b){const cx=a.x+a.w/2,cy=a.y+a.h/2,dx=b.x+b.w/2-cx,dy=b.y+b.h/2-cy;const t=1/Math.max(Math.abs(dx)/(a.w/2),Math.abs(dy)/(a.h/2));return {x:cx+dx*t,y:cy+dy*t};}
function wrapLabel(value,max=23){const chars=Array.from(value);const lines=[];while(chars.length&&lines.length<3){let s=chars.splice(0,max).join('');if(chars.length&&lines.length===2)s=s.slice(0,-1)+'…';lines.push(s);}return lines;}
export function makeDiagram(graph){
 const fig=element('figure','hce-diagram'),head=element('figcaption','hce-diagram-head');
 head.append(element('strong','hce-diagram-title',graph.title),element('span','hce-diagram-meta',graph.nodes.length+' nodos · '+graph.links.length+' conexiones'));fig.append(head);
 const viewport=element('div','hce-diagram-canvas');
 const {width,height,positions}=layoutDiagram(graph);
 const svg=svgEl('svg',{viewBox:'0 0 '+width+' '+height,width,height,role:'img','aria-label':graph.title,class:'hce-diagram-svg'});
 svg.append(svgEl('title',{},graph.title));
 svg.append(svgEl('desc',{},graph.nodes.map(n=>n.id+': '+n.label).join('; ')+'. '+graph.links.map(e=>e.source+' → '+e.target+(e.relation?' ('+e.relation+')':'')).join('; ')));
 // Draw relations before nodes. All user-provided data becomes text, never markup.
 for(const e of graph.links){
  const a=positions.get(e.source),b=positions.get(e.target);
  const group=svgEl('g',{class:'hce-diagram-edge'});
  group.append(svgEl('title',{},e.source+' → '+e.target+(e.relation?' · '+e.relation:'')+(e.confidence?' · '+e.confidence:'')));
  let start,end,mid;
  if(e.source===e.target){
   start={x:a.x+a.w-36,y:a.y};end={x:a.x+a.w-8,y:a.y};mid={x:a.x+a.w-22,y:a.y-12};
   group.append(svgEl('path',{d:'M '+start.x+' '+start.y+' C '+start.x+' '+(a.y-22)+' '+(end.x+20)+' '+(a.y-22)+' '+end.x+' '+end.y,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }else{
   start=clip(a,b);end=clip(b,a);mid={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
   group.append(svgEl('line',{x1:start.x,y1:start.y,x2:end.x,y2:end.y,stroke:'#71717a','stroke-width':1.5,'stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  }
  if(graph.directed){const theta=e.source===e.target?Math.PI/2:Math.atan2(end.y-start.y,end.x-start.x),len=8;const x1=end.x-len*Math.cos(theta-.48),y1=end.y-len*Math.sin(theta-.48),x2=end.x-len*Math.cos(theta+.48),y2=end.y-len*Math.sin(theta+.48);group.append(svgEl('path',{d:'M '+x1+' '+y1+' L '+end.x+' '+end.y+' L '+x2+' '+y2,fill:'none',stroke:'#71717a','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round'}));}
  if(e.relation&&graph.links.length<=20&&e.source!==e.target)group.append(svgEl('text',{x:mid.x,y:mid.y-5,'text-anchor':'middle','font-size':11,fill:'#52525b',class:'hce-diagram-edge-label'},e.relation.slice(0,23)));
  svg.append(group);
 }
 for(const n of graph.nodes){
  const p=positions.get(n.id),g=svgEl('g',{class:'hce-diagram-node'+(n.accent?' is-accent':'')});
  g.append(svgEl('title',{},[n.label,n.detail,n.community].filter(Boolean).join(' · ')));
  g.append(svgEl('rect',{x:p.x,y:p.y,width:p.w,height:p.h,rx:7,fill:'#fafafa',stroke:'#71717a','stroke-width':n.accent?2:1.2}));
  const lines=wrapLabel(n.label),first=p.y+p.h/2-(lines.length-1)*7+(n.detail||n.community?-4:4);
  lines.forEach((line,i)=>g.append(svgEl('text',{x:p.x+p.w/2,y:first+i*14,'text-anchor':'middle','font-size':12,'font-weight':600,fill:'#18181b',class:'hce-diagram-label'},line)));
  if(lines.length<3&&(n.detail||n.community))g.append(svgEl('text',{x:p.x+p.w/2,y:p.y+p.h-9,'text-anchor':'middle','font-size':10,fill:'#52525b',class:'hce-diagram-detail'},(n.detail||n.community).slice(0,27)));
  svg.append(g);
 }
 viewport.append(svg);fig.append(viewport);
 if(graph.links.some(e=>e.confidence==='INFERRED'))fig.append(element('div','hce-diagram-legend','Línea discontinua: relación inferida'));
 return fig;
}
export function decorateDiagrams(root){
 const blocks=[...root.querySelectorAll('pre > code.language-hashcod-diagram')];
 for(const [index,code] of blocks.entries()){
  try{if(index>=24)throw Error('Máximo de 24 diagramas renderizados por documento.');code.parentElement.replaceWith(makeDiagram(parseDiagram(code.textContent)));}
  catch(error){const panel=element('div','hce-diagram hce-diagram-error','Diagrama: '+error.message);panel.setAttribute('role','status');code.parentElement.before(panel);}
 }
}
