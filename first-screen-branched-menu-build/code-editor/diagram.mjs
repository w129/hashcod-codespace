// HFM native graph syntax and Graphify node-link JSON subset. No executable input.
export const DIAGRAM_TEMPLATE = 'node inicio "Inicio" start\nnode proceso "Validación"\nnode fin "Resultado" end\n\ninicio -> proceso\nproceso -> fin';
const MAX_NODES=32, MAX_EDGES=64, MAX_INPUT=65536;
const shapes=new Set(['step','start','end','decision']);
const quoted='"(?:[^"\\\\\\r\\n]|\\\\.)*"';
const idPattern='[A-Za-z_][A-Za-z0-9_.-]{0,63}';
const nodeLine=new RegExp('^node\\s+('+idPattern+')\\s+('+quoted+')(?:\\s+(step|start|end|decision))?$');
const edgeLine=new RegExp('^('+idPattern+')\\s*->\\s*('+idPattern+')(?:\\s+('+quoted+'))?$');
const label=(s,max,field)=>{if(typeof s!=='string'||!s.trim()||s.length>max||/[\u0000-\u001f\u007f]/.test(s))throw Error(field+' inválido (máximo '+max+' caracteres).');return s.trim();};
function normalized(nodes,links,title='',directed=true){
 if(!Array.isArray(nodes)||!Array.isArray(links)||!nodes.length||nodes.length>MAX_NODES||links.length>MAX_EDGES)throw Error('Usa de 1 a '+MAX_NODES+' nodos y hasta '+MAX_EDGES+' relaciones.');
 const ids=new Set();
 const ns=nodes.map(n=>{
  if(!n||typeof n!=='object'||!['string','number'].includes(typeof n.id))throw Error('Nodo sin ID válido.');
  const id=String(n.id);if(!id||id.length>256||ids.has(id))throw Error('ID de nodo inválido o duplicado: '+id.slice(0,64));ids.add(id);
  return {id,label:label(n.label??n.name??id,80,'Texto del nodo'),shape:shapes.has(n.shape)?n.shape:'step'};
 });
 const es=links.map(e=>{
  if(!e||typeof e!=='object'||!['string','number'].includes(typeof e.source)||!['string','number'].includes(typeof e.target))throw Error('Relación sin origen o destino.');
  const source=String(e.source),target=String(e.target);
  if(!ids.has(source)||!ids.has(target))throw Error('Relación con nodo inexistente: '+source.slice(0,64)+' → '+target.slice(0,64));
  const raw=e.label??e.relation??'';
  return {source,target,label:raw===''?'':label(raw,64,'Texto de relación')};
 });
 return {title:title?label(title,100,'Título'):'',directed:directed!==false,nodes:ns,links:es};
}
export function parseDiagram(source){
 if(typeof source!=='string'||new TextEncoder().encode(source).length>MAX_INPUT)throw Error('El diagrama supera el límite de 64 KiB de texto.');
 const body=source.trim();
 if(body.startsWith('{')){
  let data;try{data=JSON.parse(body);}catch{throw Error('JSON de Graphify inválido.');}
  if(!data||typeof data!=='object')throw Error('JSON de Graphify inválido.');
  return normalized(data.nodes,data.links??data.edges,data.title??'',data.directed);
 }
 const nodes=[],links=[];let title='';
 for(const [i,raw] of body.split(/\r?\n/).entries()){
  const line=raw.trim();if(!line||line.startsWith('#'))continue;
  const t=/^title\s+(".*")$/.exec(line),n=nodeLine.exec(line),e=edgeLine.exec(line);
  try{
   if(t)title=JSON.parse(t[1]);
   else if(n)nodes.push({id:n[1],label:JSON.parse(n[2]),shape:n[3]||'step'});
   else if(e)links.push({source:e[1],target:e[2],label:e[3]?JSON.parse(e[3]):''});
   else throw Error('usa node ID "Texto" o ID -> ID "Relación".');
  }catch(error){throw Error('Línea '+(i+1)+': '+error.message);}
  if(nodes.length>MAX_NODES||links.length>MAX_EDGES)throw Error('El diagrama supera el límite de nodos o relaciones.');
 }
 return normalized(nodes,links,title);
}

// Breadth-first layers: stable, bounded even for cycles/disconnected components.
// Wrap wide layers to three nodes per row for readable document layouts.
export function layoutDiagram(graph){
 const adj=new Map(graph.nodes.map(n=>[n.id,[]])),incoming=new Map(graph.nodes.map(n=>[n.id,0]));
 for(const e of graph.links){adj.get(e.source).push(e.target);incoming.set(e.target,incoming.get(e.target)+1);}
 const ranks=new Map(),queue=[];
 const seed=id=>{if(!ranks.has(id)){ranks.set(id,0);queue.push(id);}};
 for(const n of graph.nodes)if(incoming.get(n.id)===0)seed(n.id);
 const walk=()=>{for(let i=0;i<queue.length;i++){const id=queue[i];for(const next of adj.get(id)){if(!ranks.has(next)){ranks.set(next,ranks.get(id)+1);queue.push(next);}}}queue.length=0;};
 walk();for(const n of graph.nodes)if(!ranks.has(n.id)){seed(n.id);walk();}
 const grouped=new Map();
 for(const n of graph.nodes){const rank=ranks.get(n.id);if(!grouped.has(rank))grouped.set(rank,[]);grouped.get(rank).push(n);}
 const rows=[];for(const rank of [...grouped.keys()].sort((a,b)=>a-b)){const list=grouped.get(rank);for(let i=0;i<list.length;i+=3)rows.push(list.slice(i,i+3));}
 const W=204,H=100,GAP=60,ROW=190,PAD=64;
 const cols=Math.max(...rows.map(row=>row.length)),mainWidth=cols*W+(cols-1)*GAP;
 const nodes=rows.flatMap((row,r)=>row.map((n,i)=>({...n,row:r,x:PAD+(mainWidth-(row.length*W+(row.length-1)*GAP))/2+i*(W+GAP),y:PAD+r*ROW,w:W,h:H})));
 const byId=new Map(nodes.map(n=>[n.id,n]));
 const center=n=>n.x+n.w/2;
 const links=[];let lanes=0;
 for(const [i,e] of graph.links.entries()){
  const a=byId.get(e.source),b=byId.get(e.target),ax=center(a),bx=center(b),ay=a.y+a.h,by=b.y;
  let points;
  if(b.row===a.row+1){
   const mid=ay+(by-ay)/2+((i%5)-2)*8;
   points=[[ax,ay],[ax,mid],[bx,mid],[bx,by]];
  }else{
   // Route returns, loops and non-adjacent links through the outside gutter.
   const lane=PAD+mainWidth+32+12*lanes++;
   const out=ay+20+((i%4)*10);
   if(b.row===a.row){const end=b.y+b.h;points=[[ax,ay],[ax,out],[lane,out],[lane,end+62],[bx,end+62],[bx,end]];}
   else{const enter=by-20-((i%4)*10);points=[[ax,ay],[ax,out],[lane,out],[lane,enter],[bx,enter],[bx,by]];}
  }
  points=points.filter((p,k)=>!k||p[0]!==points[k-1][0]||p[1]!==points[k-1][1]);
  links.push({...e,points});
 }
 return {nodes,links,width:PAD*2+mainWidth+(lanes?32+12*lanes:0),height:PAD*2+(rows.length-1)*ROW+H+(links.some(e=>byId.get(e.source).row===byId.get(e.target).row)?65:0)};
}
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function wrap(text,limit){
 const rows=[];let line='';
 for(const word of text.split(/\s+/)){
  let rest=word;
  if(line&&line.length+1+rest.length>limit){rows.push(line);line='';}
  while(rest.length>limit){rows.push(rest.slice(0,limit));rest=rest.slice(limit);}
  if(rest)line+=(line?' ':'')+rest;
 }
 if(line)rows.push(line);return rows;
}
const attr=(name,value)=>' '+name+'="'+escape(value)+'"';
function txt(x,y,s,cls,size=13){
 return '<text'+attr('x',x)+attr('y',y)+attr('class',cls)+attr('font-size',size)+' font-family="ui-sans-serif, system-ui, sans-serif" text-anchor="middle">'+escape(s)+'</text>';
}
// Only generated geometry + escaped text; no external resources, SVG user markup,
// marker IDs, scripts, or foreignObject. Theme is selected by the host CSS.
export function diagramSvg(graph){
 const {nodes,links,width,height}=layoutDiagram(graph);
 let svg='<svg xmlns="http://www.w3.org/2000/svg" class="hce-diagram-svg" role="img"'+attr('aria-label',graph.title||'Diagrama de '+nodes.length+' nodos')+attr('viewBox','0 0 '+width+' '+height)+attr('width',width)+attr('height',height)+'><title>'+escape(graph.title||'Diagrama HFM')+'</title>';
 for(const e of links){
  const p=e.points,last=p[p.length-1],prev=p[p.length-2],dx=last[0]-prev[0],dy=last[1]-prev[1],len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len;
  svg+='<polyline class="hce-diagram-edge" fill="none" stroke="#71717a" stroke-width="1.5" stroke-linejoin="round"'+attr('points',p.map(v=>v.join(',')).join(' '))+'/>';
  if(graph.directed)svg+='<polygon class="hce-diagram-arrow" fill="#71717a"'+attr('points',[last,[last[0]-ux*9+uy*4,last[1]-uy*9-ux*4],[last[0]-ux*9-uy*4,last[1]-uy*9+ux*4]].map(v=>v.join(',')).join(' '))+'/>';
  if(e.label){
   const rows=wrap(e.label,22);
   let seg=[p[0],p[1]];for(let j=1;j<p.length;j++)if(p[j][1]===p[j-1][1]&&Math.abs(p[j][0]-p[j-1][0])>Math.abs(seg[1][0]-seg[0][0]))seg=[p[j-1],p[j]];
   const cx=(seg[0][0]+seg[1][0])/2,cy=(seg[0][1]+seg[1][1])/2;
   const bw=Math.max(...rows.map(r=>r.length))*7+10,bh=rows.length*14+4,x=Math.max(bw/2+2,Math.min(width-bw/2-2,cx));
   svg+='<rect class="hce-diagram-label-bg" fill="#ffffff"'+attr('x',x-bw/2)+attr('y',cy-bh/2)+attr('width',bw)+attr('height',bh)+' rx="3"/>';
   rows.forEach((r,k)=>{svg+=txt(x,cy-(rows.length-1)*7+4+k*14,r,'hce-diagram-label',11);});
  }
 }
 for(const n of nodes){
  const {x,y,w,h}=n,cx=x+w/2,cy=y+h/2;
  const cls='hce-diagram-node'+(n.shape==='start'||n.shape==='end'?' is-terminal':'');
  const common=attr('class',cls)+' fill="#fafafa" stroke="#71717a" stroke-width="1.2"';
  if(n.shape==='decision')svg+='<polygon'+common+attr('points',[[cx,y],[x+w,cy],[cx,y+h],[x,cy]].map(v=>v.join(',')).join(' '))+'/>';
  else svg+='<rect'+common+attr('x',x)+attr('y',y)+attr('width',w)+attr('height',h)+attr('rx',n.shape==='step'?8:32)+'/>';
  const lines=wrap(n.label,n.shape==='decision'?16:24);
  // For lengthy decision labels the full title remains accessible; render smaller text.
  const size=n.shape==='decision'?10:13,spacing=n.shape==='decision'?11:15;
  svg+='<g><title>'+escape(n.label)+'</title>';lines.forEach((s,i)=>{svg+=txt(cx,cy-(lines.length-1)*spacing/2+4+i*spacing,s,'hce-diagram-text',size);});svg+='</g>';
 }
 return svg+'</svg>';
}
export function decorateDiagrams(root){
 for(const code of root.querySelectorAll('pre > code.language-hashcod-diagram')){
  const pre=code.parentElement,figure=document.createElement('figure');
  figure.className='hce-diagram';
  try{
   const graph=parseDiagram(code.textContent);
   const caption=document.createElement('figcaption');caption.className='hce-diagram-head';caption.textContent=graph.title||'Graphify · '+graph.nodes.length+' nodos · '+graph.links.length+' relaciones';
   const canvas=document.createElement('div');canvas.className='hce-diagram-canvas';canvas.innerHTML=diagramSvg(graph);
   figure.append(caption,canvas);pre.replaceWith(figure);
  }catch(error){
   figure.classList.add('hce-diagram-error');figure.textContent='Diagrama: '+error.message;pre.replaceWith(figure);figure.append(pre);
  }
 }
}
