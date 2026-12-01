import {locateDiagram} from './diagram-styles.mjs';
import {rawDiagram,parseDiagram,layoutDiagram,DIAGRAM_SHAPES,validDiagramColor} from './hfm-diagram.mjs';

export function applyDiagramOperation(source,op){
 const raw=rawDiagram(source),graph=parseDiagram(source);
 const nodes=raw.nodes,links=raw.links??raw.edges;
 const at=id=>nodes.find(n=>String(n.id)===id);
 const node=at(op.id);
 const label=(v,max=100)=>typeof v==='string'?v.trim().slice(0,max):'';
 const need=(v,msg)=>{if(!v)throw Error(msg);};
 const fresh=()=>{let i=1;while(at('node_'+i))i++;return 'node_'+i;};
 const position=(v)=>Math.max(0,Math.min(12000,Math.round(v)));
 const manual=()=>{
  const l=layoutDiagram(graph);for(const n of nodes){const p=l.positions.get(String(n.id));n.x=position(p.x-32);n.y=position(p.y-32);}
  raw.layout='manual';
 };
 switch(op.action){
  case 'add':{
   need(nodes.length<48,'Máximo de 48 figuras.');need(DIAGRAM_SHAPES.includes(op.shape),'Figura inválida.');
   const n={id:fresh(),label:label(op.label)||'Nueva figura',shape:op.shape};
   if(raw.layout==='manual'){const l=layoutDiagram(graph);n.x=0;n.y=position(l.height-32);}
   nodes.push(n);break;
  }
  case 'edit':
   need(node,'Selecciona una figura.');need(label(op.label),'El nombre no puede quedar vacío.');
   node.label=label(op.label);if(DIAGRAM_SHAPES.includes(op.shape))node.shape=op.shape;
   if(typeof op.detail==='string')node.detail=label(op.detail,80);break;
  case 'title':need(label(op.title),'Escribe un título.');raw.title=label(op.title);break;
  case 'color':
   need(node,'Selecciona una figura.');if(op.color==='')delete node.color;else{need(validDiagramColor(op.color),'Color inválido.');node.color=validDiagramColor(op.color);}break;
  case 'layout':
   need(['vertical','horizontal'].includes(op.layout),'Distribución inválida.');raw.layout=op.layout;
   for(const n of nodes){delete n.x;delete n.y;}break;
  case 'move':
   need(node&&Number.isFinite(op.x)&&Number.isFinite(op.y),'Posición inválida.');manual();node.x=position(op.x);node.y=position(op.y);break;
  case 'duplicate':{
   need(node&&nodes.length<48,'No se puede duplicar la figura.');
   const n={...node,id:fresh(),label:label((node.label??String(node.id))+' (copia)')};
   if(raw.layout==='manual'){n.x=position((n.x??0)+35);n.y=position((n.y??0)+35);}
   nodes.push(n);break;
  }
  case 'connect':
   need(at(op.from)&&at(op.to)&&links.length<120,'Selecciona dos figuras y comprueba el límite de conexiones.');
   links.push({source:at(op.from).id,target:at(op.to).id,relation:label(op.label,64)});break;
  case 'delete':
   need(node&&nodes.length>1,'Debe quedar al menos una figura.');
   nodes.splice(nodes.indexOf(node),1);
   for(let i=links.length-1;i>=0;i--)if(String(links[i].source)===op.id||String(links[i].target)===op.id)links.splice(i,1);break;
  case 'unlink':
   need(Number.isInteger(op.index)&&op.index>=0&&op.index<links.length,'Conexión inválida.');links.splice(op.index,1);break;
  default:throw Error('Operación no válida.');
 }
 // JSON retains upstream fields not used by the renderer. Text directives convert losslessly
 // in graph meaning; their comments are retained as non-rendered sourceComments.
 if(!source.trimStart().startsWith('{')){const comments=source.split(/\r?\n/).filter(l=>l.trimStart().startsWith('#'));if(comments.length)raw.sourceComments=comments;}
 const result=JSON.stringify(raw,null,2);
 parseDiagram(result);return result;
}
export function editVisualDiagram(doc,args){
 const block=locateDiagram(doc,args);if(!block)return null;
 const nl=block.body.includes('\r\n')?'\r\n':'\n';
 return {from:block.from,to:block.to,insert:applyDiagramOperation(block.body,args.op).replace(/\n/g,nl)+nl};
}
