// Native HFM visual profiles inspired by open-source diagram/UI libraries.
export const DIAGRAM_STYLES=Object.freeze([
 ['original','HFM Original'],['flow','Flow · React Flow'],['workflow','Workflow · Overflow'],
 ['technical','Technical · X6'],['sketch','Sketch · Mermaid'],['beam','Beam · Magic UI']
].map(pair=>Object.freeze(pair)));
export const diagramStyle=value=>DIAGRAM_STYLES.some(([id])=>id===value)?value:'original';
const normalized=body=>String(body).replace(/\r\n?/g,'\n').trim();
export function locateDiagram(doc,{source,index,total}={}){
 if(typeof doc!=='string'||typeof source!=='string'||!Number.isSafeInteger(index)||!Number.isSafeInteger(total))return null;
 const rows=doc.match(/[^\n]*\n|[^\n]+$/g)||[],matches=[];
 let offset=0,fence=null;
 for(const row of rows){
  const start=offset;offset+=row.length;
  const line=row.replace(/\r?\n$/,'');
  if(fence){
   const end=/^ {0,3}(~{3,}|\x60{3,})[ \t]*$/.exec(line);
   if(end&&end[1][0]===fence.char&&end[1].length>=fence.len){
    if(fence.diagram)matches.push({from:fence.body,to:start,body:doc.slice(fence.body,start)});
    fence=null;
   }
   continue;
  }
  const open=/^( {0,3})(~{3,}|\x60{3,})(.*)$/.exec(line);
  if(open)fence={char:open[2][0],len:open[2].length,diagram:open[1]===''&&open[3].trim()==='hashcod-diagram',body:offset};
 }
 const candidates=matches.filter(m=>normalized(m.body)===normalized(source));
 if(candidates.length!==total||index<0||index>=total)return null;
 return candidates[index];
}
export function editDiagramStyle(doc,args={}){
 const {style}=args;if(!DIAGRAM_STYLES.some(([id])=>id===style))return null;
 const match=locateDiagram(doc,args);if(!match)return null;
 const nl=match.body.includes('\r\n')?'\r\n':'\n';
 let body;
 if(match.body.trimStart().startsWith('{')){
  let data;try{data=JSON.parse(match.body);}catch{return null;}
  if(!data||Array.isArray(data)||typeof data!=='object')return null;
  data.style=style;body=JSON.stringify(data,null,2).replace(/\n/g,nl)+nl;
 }else{
  const lines=match.body.match(/[^\n]*\n|[^\n]+$/g)||[];
  body='style "'+style+'"'+nl+lines.filter(line=>!/^style\s+"(?:[^"\\]|\\.)*"\s*$/.test(line.trim())).join('');
 }
 return {from:match.from,to:match.to,insert:body};
}
