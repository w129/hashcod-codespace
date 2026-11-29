// Explicit local file save. No network requests, account IDs or server storage.
export async function saveLocalFile({name,doc,previous,picker,download}){
 if(typeof picker!=='function'){download(doc,name);return {status:'download'};}
 let handle=previous?.name===name?previous.handle:null;
 if(handle&&typeof handle.queryPermission==='function'){
  const permission=await handle.queryPermission({mode:'readwrite'});
  if(permission!=='granted')handle=null;
 }
 if(!handle){
  try{handle=await picker({suggestedName:name});}
  catch(error){
   if(error?.name==='AbortError')return {status:'cancelled'};
   if(error?.name==='SecurityError'||error?.name==='NotSupportedError'){download(doc,name);return {status:'download'};}
   throw error;
  }
 }
 let writable;
 try{
  writable=await handle.createWritable();
  await writable.write(new Blob([doc],{type:'text/plain;charset=utf-8'}));
  await writable.close();
 }catch(error){
  try{await writable?.abort();}catch{}
  if(error?.name==='AbortError')return {status:'cancelled'};
  throw error;
 }
 return {status:'saved',name,handle};
}
