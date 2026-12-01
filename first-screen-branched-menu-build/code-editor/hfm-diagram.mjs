import {diagramToolbar} from './diagram-toolbar.mjs';
import {DIAGRAM_STYLES,diagramStyle} from './diagram-styles.mjs';
// HFM native graph directive. Compatible with the node-link JSON exported by Graphify.
// Independent implementation; see docs/CODE_EDITOR.md for upstream design references.
export const DIAGRAM_EXAMPLE=JSON.stringify({title:'Diagrama',directed:true,nodes:[{id:'a',label:'Inicio'},{id:'b',label:'Proceso'},{id:'c',label:'Resultado'}],links:[{source:'a',target:'b',relation:'inicia'},{source:'b',target:'c',relation:'genera'}]},null,2);
const MAX_NODES=48, MAX_LINKS=120;
function requireValue(ok,message){if(!ok)throw Error(message);}
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
function idOf(v){return typeof v==='string'||Number.isSafeInteger(v)?String(v):'';}
// HFM source syntax is an alternative to Graphify node-link JSON.
export const DIAGRAM_SOURCE='node inicio "Inicio" start\nnode proceso "Validación"\nnode fin "Resultado" end\n\ninicio -> proceso\nproceso -> fin';
export const DIAGRAM_SHAPES=['step','start','end','decision','circle','database','document','note'];
const sourceShapes=new Set(DIAGRAM_SHAPES);
export const validDiagramColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():'';
const coord=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=12000?Math.round(v):null;
function parseSource(body){
 const nodes=[],links=[];let title='Diagrama',style='original';
 for(const [i,raw] of body.split(/\r?\n/).entries()){
  const line=raw.trim();if(!line||line.startsWith('#'))continue;
  const n=/^node\s+([A-Za-z_][A-Za-z0-9_.-]{0,63})\s+("(?:[^"\\]|\\.)*")(?:\s+(step|start|end|decision|circle|database|document|note))?$/.exec(line);
  const e=/^([A-Za-z_][A-Za-z0-9_.-]{0,63})\s*->\s*([A-Za-z_][A-Za-z0-9_.-]{0,63})(?:\s+("(?:[^"\\]|\\.)*"))?$/.exec(line);
  const t=/^title\s+(".*")$/.exec(line),theme=/^style\s+(".*")$/.exec(line);
  try{
   if(n)nodes.push({id:n[1],label:JSON.parse(n[2]),shape:n[3]||'step'});
   else if(e)links.push({source:e[1],target:e[2],relation:e[3]?JSON.parse(e[3]):''});
   else if(t)title=JSON.parse(t[1]);
   else if(theme)style=diagramStyle(JSON.parse(theme[1]));
   else throw Error('usa node ID "Texto" o ID -> ID "Relación".');
  }catch(error){throw Error('Línea '+(i+1)+': '+error.message);}
  requireValue(nodes.length<=MAX_NODES&&links.length<=MAX_LINKS,'Demasiados nodos o conexiones.');
 }
 return {title,directed:true,nodes,links,style};
}

export function rawDiagram(source){
 requireValue(typeof source==='string'&&source.length<=262144&&new TextEncoder().encode(source).length<=262144,'El diagrama supera 256 KiB de texto.');
 let raw;if(source.trim().startsWith('{')){try{raw=JSON.parse(source);}catch{throw Error('JSON inválido. Revisa comas, comillas y llaves.');}}else raw=parseSource(source);
 return raw;
}
export function parseDiagram(source){
 const raw=rawDiagram(source);
 requireValue(raw&&Array.isArray(raw.nodes)&&Array.isArray(raw.links??raw.edges),'Define las listas nodes y links (o edges).');
 const links=raw.links??raw.edges;
 requireValue(raw.nodes.length>0&&raw.nodes.length<=MAX_NODES,'El diagrama admite de 1 a 48 nodos.');
 requireValue(links.length<=MAX_LINKS,'El diagrama admite hasta 120 conexiones.');
 const ids=new Set();
 const nodes=raw.nodes.map((n,i)=>{
  requireValue(n&&typeof n==='object','Nodo inválido.');
  const id=idOf(n.id);requireValue(id.length>0&&id.length<=160&&!ids.has(id),'Identificador vacío, largo o duplicado: nodo '+(i+1));ids.add(id);
  return {id,label:clean(n.label,100)||id.slice(0,100),detail:clean(n.detail,80),community:clean(n.community_name,60)||idOf(n.community).slice(0,60),accent:n.accent===true,shape:sourceShapes.has(n.shape)?n.shape:'step',...(validDiagramColor(n.color)?{color:validDiagramColor(n.color)}:{}),...(coord(n.x)!==null&&coord(n.y)!==null?{x:coord(n.x),y:coord(n.y)}:{})};
 });
 const edges=links.map((e,i)=>{
  requireValue(e&&typeof e==='object','Conexión inválida.');
  const source=idOf(e.source),target=idOf(e.target);
  requireValue(ids.has(source)&&ids.has(target),'Conexión '+(i+1)+' apunta a un nodo inexistente.');
  return {source,target,relation:clean(e.relation??e.label,64),confidence:clean(e.confidence,30)};
 });
 return {title:clean(raw.title,100)||'Diagrama',directed:raw.directed!==false,nodes,links:edges,style:diagramStyle(raw.style),...(raw.layout==='horizontal'||raw.layout==='manual'?{layout:raw.layout}:{})};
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
 const nodeWidth=232,nodeHeight=92,gap=58,stepY=166,pad=32,positions=new Map();
 const maxCols=Math.max(1,...rows.map(row=>row.length));
 const mainWidth=maxCols*nodeWidth+(maxCols-1)*gap;
 rows.forEach((row,i)=>{const left=pad+(mainWidth-row.length*nodeWidth-(row.length-1)*gap)/2;row.forEach((id,j)=>positions.set(id,{x:left+j*(nodeWidth+gap),y:pad+i*stepY,w:nodeWidth,h:nodeHeight,row:i,shape:graph.nodes.find(n=>n.id===id).shape}));});
 // Reserve a dedicated outside channel for backward and long-distance edges.
 const outside=graph.links.some(e=>Math.abs(positions.get(e.source).row-positions.get(e.target).row)>1||positions.get(e.target).row<positions.get(e.source).row);
 const width=mainWidth+2*pad+(outside?100:0);
 const height=pad*2+(rows.length-1)*stepY+nodeHeight+(outside||graph.links.some(e=>positions.get(e.source).row===positions.get(e.target).row)?52:0);
 if(graph.layout==='horizontal'||graph.layout==='manual'){
  const manual=graph.layout==='manual';
  for(const n of graph.nodes){const p=positions.get(n.id);if(manual&&n.x!==undefined){p.x=n.x+32;p.y=n.y+32;}else if(!manual){const x=p.x;p.x=(p.y-pad)*1.8+pad;p.y=(x-pad)*.64+pad;}}
  const w=Math.max(...Array.from(positions.values(),p=>p.x+p.w))+64;
  const h=Math.max(...Array.from(positions.values(),p=>p.y+p.h))+64;
  return {width:w,height:h,positions,channel:w-20,free:true};
 }
 return {width,height,positions,channel:pad+mainWidth+26};
}
const NS='http://www.w3.org/2000/svg';
function svgEl(tag,attrs={},label){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label!==undefined)n.textContent=label;return n;}
function element(tag,cls,label){const n=document.createElement(tag);n.className=cls;if(label!==undefined)n.textContent=label;return n;}
// Orthogonal connectors keep the flow readable and avoid passing through intermediate nodes.
export function routeDiagramEdge(a,b,channel,index=0,free=false){
 const ax=a.x+a.w/2,bx=b.x+b.w/2,ay=a.y+a.h,by=b.y;
 const lane=index%4*6;
 if(a===b){
  const portY=a.shape==='decision'?ay-18*a.h/a.w:ay;
  return [[ax-18,portY],[ax-18,ay+28+lane],[ax+18,ay+28+lane],[ax+18,portY]];
 }
 if(free){
  const ac=[ax,a.y+a.h/2],bc=[bx,b.y+b.h/2],dx=bc[0]-ac[0],dy=bc[1]-ac[1];
  if(!dx&&!dy)return [[ax,ay],[ax,ay+25],[bx+20,ay+25],[bx+20,ay]];
  const clip=(p,x,y)=>{const cx=p.x+p.w/2,cy=p.y+p.h/2;const xx=Math.abs(x)/(p.w/2),yy=Math.abs(y)/(p.h/2);const t=1/(p.shape==='decision'?xx+yy:p.shape==='circle'?Math.hypot(xx,yy):Math.max(xx,yy));return [cx+x*t,cy+y*t];};
  return [clip(a,dx,dy),clip(b,-dx,-dy)];
 }
 if(b.row===a.row+1){
  const middle=ay+(by-ay)/2+(index%5-2)*5;
  return [[ax,ay],[ax,middle],[bx,middle],[bx,by]];
 }
 if(a.row===b.row){
  const y=ay+25+lane;
  return [[ax,ay],[ax,y],[bx,y],[bx,b.y+b.h]];
 }
 const x=channel+lane*3;
 const enter=Math.max(8,by-22-lane);
 return [[ax,ay],[ax,ay+22+lane],[x,ay+22+lane],[x,enter],[bx,enter],[bx,by]];
}
function wrapLabel(value,max=23,maxLines=3){
 const lines=[];let line='';
 for(const word of value.split(/\s+/)){
  let rest=Array.from(word);
  if(line&&Array.from(line).length+1+rest.length>max){lines.push(line);line='';}
  while(rest.length>max){lines.push(rest.splice(0,max).join(''));}
  if(rest.length)line+=(line?' ':'')+rest.join('');
 }
 if(line)lines.push(line);
 if(lines.length>maxLines){const visible=lines.slice(0,maxLines);visible[maxLines-1]=Array.from(visible[maxLines-1]).slice(0,max-1).join('')+'…';return visible;}
 return lines;
}
export function makeDiagram(graph,control=null){
 const fig=element('figure','hce-diagram'),head=element('figcaption','hce-diagram-head');
  const theme=diagramStyle(graph.style);fig.setAttribute('data-diagram-style',theme);
 const meta=element('div','hce-diagram-actions');
 meta.append(element('span','hce-diagram-meta',graph.nodes.length+' nodos · '+graph.links.length+' conexiones'));
 if(control){
  const select=element('select','hce-diagram-style-select');select.setAttribute('aria-label','Estilo del diagrama');
  for(const [id,label] of DIAGRAM_STYLES){const option=element('option','',label);option.setAttribute('value',id);if(id===theme)option.setAttribute('selected','');select.append(option);}
  select.setAttribute('data-hfm-diagram-source',control.source);select.setAttribute('data-hfm-diagram-index',String(control.index));select.setAttribute('data-hfm-diagram-total',String(control.total));select.setAttribute('data-hfm-diagram-current',theme);meta.append(select);
 }
 head.append(element('strong','hce-diagram-title',graph.title),meta);fig.append(head);
 const viewport=element('div','hce-diagram-canvas');
 if(control)fig.append(diagramToolbar());
 const {width,height,positions,channel,free}=layoutDiagram(graph);
 const svg=svgEl('svg',{viewBox:'0 0 '+width+' '+height,width,height,role:control?'group':'img','aria-label':graph.title,class:'hce-diagram-svg'+(width>420?' is-wide':''),style:'max-width:'+width+'px'});
 svg.append(svgEl('title',{},graph.title));
 svg.append(svgEl('desc',{},graph.nodes.map(n=>n.id+': '+n.label).join('; ')+'. '+graph.links.map(e=>e.source+' → '+e.target+(e.relation?' ('+e.relation+')':'')).join('; ')));
 // Draw relations before nodes. All user-provided data becomes text, never markup.
 for(const [index,e] of graph.links.entries()){
  const a=positions.get(e.source),b=positions.get(e.target);
  const group=svgEl('g',{class:'hce-diagram-edge'});
  group.append(svgEl('title',{},e.source+' → '+e.target+(e.relation?' · '+e.relation:'')+(e.confidence?' · '+e.confidence:'')));
  const points=routeDiagramEdge(a,b,channel,index,free).filter((p,i,all)=>!i||p[0]!==all[i-1][0]||p[1]!==all[i-1][1]);
  if(points.length<2)continue;
  const end=points[points.length-1],prev=points[points.length-2];
  group.append(svgEl('path',{d:points.map((p,i)=>(i?'L ':'M ')+p.join(' ')).join(' '),fill:'none',stroke:'#52525b','stroke-width':1.6,'stroke-linejoin':'round','stroke-linecap':'round','stroke-dasharray':e.confidence==='INFERRED'?'5 4':'none'}));
  if(graph.directed){const theta=Math.atan2(end[1]-prev[1],end[0]-prev[0]),len=9;const x1=end[0]-len*Math.cos(theta-.48),y1=end[1]-len*Math.sin(theta-.48),x2=end[0]-len*Math.cos(theta+.48),y2=end[1]-len*Math.sin(theta+.48);group.append(svgEl('path',{d:'M '+x1+' '+y1+' L '+end[0]+' '+end[1]+' L '+x2+' '+y2,fill:'none',stroke:'#52525b','stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round'}));}
  if(e.relation&&graph.links.length<=20){
   let segment=[points[0],points[1]];
   for(let i=1;i<points.length;i++)if(Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1])>Math.hypot(segment[1][0]-segment[0][0],segment[1][1]-segment[0][1]))segment=[points[i-1],points[i]];
   const [p,q]=segment,x=(p[0]+q[0])/2,y=(p[1]+q[1])/2,vertical=p[0]===q[0];
   const lines=wrapLabel(e.relation,vertical?14:22,2);
   lines.forEach((line,i)=>group.append(svgEl('text',{x:vertical?(x>width/2?x-10:x+10):x,y:y-5+i*13,'text-anchor':vertical?(x>width/2?'end':'start'):'middle','font-size':11,'font-weight':500,fill:'#52525b',stroke:'#ffffff','stroke-width':5,'stroke-linejoin':'round','paint-order':'stroke fill',class:'hce-diagram-edge-label'},line)));
  }
  svg.append(group);
 }
 for(const n of graph.nodes){
  const p=positions.get(n.id),g=svgEl('g',{class:'hce-diagram-node is-'+n.shape+(n.accent?' is-accent':'')});
  g.append(svgEl('title',{},[n.label,n.detail,n.community].filter(Boolean).join(' · ')));
  if(control){g.setAttribute('data-hfm-node',n.id);g.setAttribute('data-node-x',String(p.x));g.setAttribute('data-node-y',String(p.y));g.setAttribute('tabindex','0');g.setAttribute('role','button');g.setAttribute('aria-label','Editar '+n.label);}
  const style={class:'hce-diagram-shape',fill:'#ffffff',stroke:'#52525b','stroke-width':n.accent||n.shape==='end'?1.8:1.2};
  if(n.color){g.setAttribute('data-node-color','custom');const rgb=n.color.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);g.setAttribute('style','--hfm-node-fill:'+n.color+';--hfm-node-text:'+(rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722>.179?'#111111':'#ffffff'));}
  if(n.shape==='circle')g.append(svgEl('ellipse',{...style,cx:p.x+p.w/2,cy:p.y+p.h/2,rx:p.w/2,ry:p.h/2}));
  else if(n.shape==='database')g.append(svgEl('path',{...style,d:'M '+p.x+' '+(p.y+14)+' Q '+(p.x+p.w/2)+' '+(p.y-14)+' '+(p.x+p.w)+' '+(p.y+14)+' V '+(p.y+p.h-14)+' Q '+(p.x+p.w/2)+' '+(p.y+p.h+14)+' '+p.x+' '+(p.y+p.h-14)+' Z M '+p.x+' '+(p.y+14)+' Q '+(p.x+p.w/2)+' '+(p.y+42)+' '+(p.x+p.w)+' '+(p.y+14)}));
  else if(n.shape==='note')g.append(svgEl('path',{...style,d:'M '+p.x+' '+p.y+' H '+(p.x+p.w)+' V '+(p.y+p.h-22)+' L '+(p.x+p.w-22)+' '+(p.y+p.h)+' H '+p.x+' Z M '+(p.x+p.w-22)+' '+(p.y+p.h)+' V '+(p.y+p.h-22)+' H '+(p.x+p.w)}));
  else if(n.shape==='document')g.append(svgEl('path',{...style,d:'M '+p.x+' '+p.y+' H '+(p.x+p.w-22)+' L '+(p.x+p.w)+' '+(p.y+22)+' V '+(p.y+p.h)+' H '+p.x+' Z M '+(p.x+p.w-22)+' '+p.y+' V '+(p.y+22)+' H '+(p.x+p.w)}));
  else if(n.shape==='decision')g.append(svgEl('polygon',{...style,points:[[p.x+p.w/2,p.y],[p.x+p.w,p.y+p.h/2],[p.x+p.w/2,p.y+p.h],[p.x,p.y+p.h/2]].map(v=>v.join(',')).join(' ')}));
  else if(theme==='sketch'&&n.shape==='step'){
   const x=p.x,y=p.y,w=p.w,h=p.h;
   g.append(svgEl('path',{...style,d:'M '+(x+4)+' '+(y+2)+' Q '+(x+w/2)+' '+(y-3)+' '+(x+w-4)+' '+(y+2)+' Q '+(x+w+3)+' '+(y+h/2)+' '+(x+w-2)+' '+(y+h-3)+' Q '+(x+w/2)+' '+(y+h+2)+' '+(x+3)+' '+(y+h-1)+' Q '+(x-3)+' '+(y+h/2)+' '+(x+4)+' '+(y+2)+' Z'}));
  }else g.append(svgEl('rect',{...style,x:p.x,y:p.y,width:p.w,height:p.h,rx:n.shape==='step'?({flow:8,workflow:15,technical:2,beam:15}[theme]||9):p.h/2}));
  if(theme==='flow'||theme==='workflow'){
   for(const y of [p.y,p.y+p.h])g.append(svgEl('circle',{cx:p.x+p.w/2,cy:y,r:4.5,fill:'#ffffff',stroke:'#52525b','stroke-width':1.3,class:'hce-diagram-port'}));
  }
  const lines=wrapLabel(n.label,n.shape==='decision'?15:24,n.shape==='decision'?2:3),hasDetail=Boolean(n.detail||n.community)&&lines.length<3,first=p.y+p.h/2-(lines.length-1)*8+(hasDetail?-4:5);
  lines.forEach((line,i)=>g.append(svgEl('text',{x:p.x+p.w/2,y:first+i*16,'text-anchor':'middle','font-size':n.shape==='decision'?12:14,'font-weight':600,fill:'#18181b',class:'hce-diagram-label'},line)));
  if(hasDetail)g.append(svgEl('text',{x:p.x+p.w/2,y:n.shape==='decision'?p.y+p.h/2+20:p.y+p.h-12,'text-anchor':'middle','font-size':10,fill:'#52525b',class:'hce-diagram-detail'},(n.detail||n.community).slice(0,n.shape==='decision'?16:27)));
  svg.append(g);
 }
 viewport.append(svg);fig.append(viewport);
 if(graph.links.some(e=>e.confidence==='INFERRED'))fig.append(element('div','hce-diagram-legend','Línea discontinua: relación inferida'));
 return fig;
}
export function decorateDiagrams(root,{readOnly=true}={}){
 const blocks=[...root.querySelectorAll('pre > code.language-hashcod-diagram')];
 const totals=new Map(),seen=new Map();for(const code of blocks){const key=code.textContent.trim();totals.set(key,(totals.get(key)||0)+1);}
 for(const [index,code] of blocks.entries()){
  try{if(index>=24)throw Error('Máximo de 24 diagramas renderizados por documento.');const source=code.textContent,key=source.trim(),occurrence=seen.get(key)||0;seen.set(key,occurrence+1);code.parentElement.replaceWith(makeDiagram(parseDiagram(source),readOnly?null:{source,index:occurrence,total:totals.get(key)}));}
  catch(error){const panel=element('div','hce-diagram hce-diagram-error','Diagrama: '+error.message);panel.setAttribute('role','status');code.parentElement.before(panel);}
 }
}
