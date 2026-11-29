// Local-only directory handle storage. Never upload paths, handles or contents.
const DB='hashcod-editor-local-directory', STORE='settings', KEY='save-folder';
export function folderPreference(mode,value,dbFactory=globalThis.indexedDB){
 return new Promise((resolve,reject)=>{
  if(!dbFactory){reject(new Error('IndexedDB unavailable'));return;}
  const req=dbFactory.open(DB,1);
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};
  req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error('Local folder settings blocked'));
  req.onsuccess=()=>{
   const db=req.result;
   try{
    const tx=db.transaction(STORE,mode==='get'?'readonly':'readwrite'),store=tx.objectStore(STORE);
    const op=mode==='get'?store.get(KEY):mode==='delete'?store.delete(KEY):store.put(value,KEY);
    tx.oncomplete=()=>{db.close();resolve(op.result??null);};
    tx.onabort=tx.onerror=()=>{db.close();reject(tx.error||new Error('Local folder settings unavailable'));};
   }catch(e){db.close();reject(e);}
  };
 });
}
export function safeRelativePath(name){
 if(typeof name!=='string'||!name||name.length>1024)throw new Error('Ruta inválida.');
 const parts=name.split('/');
 if(parts.some(p=>!p||p==='.'||p==='..'||/[\\:*?"<>|\u0000-\u001f\u007f]/.test(p)))throw new Error('Ruta inválida.');
 return parts;
}
export async function saveInFolder({directory,name,doc}){
 const parts=safeRelativePath(name);
 if(directory.kind!=='directory')throw new Error('Carpeta inválida.');
 // Ask while the click still grants user activation (before any other asynchronous work).
 if(typeof directory.requestPermission==='function'){
  if(await directory.requestPermission({mode:'readwrite'})!=='granted')return {status:'permission-denied'};
 }else if(typeof directory.queryPermission==='function'&&await directory.queryPermission({mode:'readwrite'})!=='granted')return {status:'permission-denied'};
 let parent=directory;
 for(const part of parts.slice(0,-1))parent=await parent.getDirectoryHandle(part,{create:true});
 const handle=await parent.getFileHandle(parts.at(-1),{create:true});
 let writable;
 try{
  writable=await handle.createWritable({keepExistingData:false});
  await writable.write(new Blob([doc],{type:'text/plain;charset=utf-8'}));
  await writable.close();
 }catch(e){try{await writable?.abort();}catch{}throw e;}
 return {status:'saved',handle,name};
}
