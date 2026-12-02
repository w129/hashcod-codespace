// Explicit HFM block; a document never initiates host operations by itself.
export const VM_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const VM_BLOCK_ID=/^[a-f0-9-]{36}$/i;
export function vmSource(id){if(!VM_UUID.test(id))throw Error('Identificador inválido');return '~~~hashcod-virtualbox\nid: '+id+'\n~~~';}
export function vmBlocks(doc){
  const result=[];let fence=null,offset=0;
  for(const line of doc.split('\n')){
    const m=/^ {0,3}([~]{3,}|[\x60]{3,})(.*)$/.exec(line);
    if(fence){
      if(m&&m[1][0]===fence.mark&&m[1].length>=fence.len&&!m[2].trim()){
        if(fence.vm){const raw=doc.slice(fence.body,offset).trim();const id=/^id:\s*([a-f0-9-]{36})$/i.exec(raw)?.[1];if(id&&VM_UUID.test(id))result.push({id,from:fence.from,to:offset+line.length});}
        fence=null;
      }
    }else if(m){fence={mark:m[1][0],len:m[1].length,vm:m[2].trim()==='hashcod-virtualbox',from:offset,body:offset+line.length+1};}
    offset+=line.length+1;
  }
  return result;
}
export function captureChange(doc,id,image){
  const found=vmBlocks(doc).filter(b=>b.id===id);
  if(found.length!==1||typeof image!=='string'||image.length>350000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))return null;
  const insert='\n\n![Captura de VirtualBox]('+image+')\n';
  if(doc.length+insert.length>512*1024)return null;
  return {from:found[0].to,insert};
}
export function decorateVirtualBox(box,{readOnly=false}={}){
  box.querySelectorAll('[data-hfm-vbox]').forEach(n=>n.removeAttribute('data-hfm-vbox'));
  for(const code of box.querySelectorAll('pre > code.language-hashcod-virtualbox')){
    const id=/^id:\s*([a-f0-9-]{36})$/i.exec(code.textContent.trim())?.[1];
    if(!id||!VM_UUID.test(id))continue;
    const card=document.createElement('div');card.className='hce-vbox-card';
    const title=document.createElement('strong');title.textContent='VirtualBox · Máquina virtual';
    const detail=document.createElement('p');detail.textContent=readOnly?'Bloque HFM de máquina virtual local.':'Conecta VirtualBox instalado en tu equipo.';
    card.append(title,detail);
    if(!readOnly){const btn=document.createElement('button');btn.type='button';btn.className='hce-vbox-open';btn.dataset.hfmVbox=id;btn.textContent='Abrir VirtualBox';card.append(btn);}
    code.parentElement.replaceWith(card);
  }
}
