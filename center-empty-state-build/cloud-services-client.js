export async function readCloudServicesStatus(signal) {
  const response = await fetch('/api/floci-console?action=status', { credentials:'same-origin', cache:'no-store', signal, headers:{'X-Requested-With':'XMLHttpRequest'} });
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel(); throw new Error('No se pudo comprobar el servicio. Inténtalo de nuevo.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No se pudo leer la respuesta del servicio.');
  const decoder = new TextDecoder('utf-8',{fatal:true}); let text='', bytes=0;
  try {
    for (;;) { const part=await reader.read(); if(part.done) break; bytes+=part.value.byteLength; if(bytes>16384) throw new Error('El servicio devolvió una respuesta no válida.'); text+=decoder.decode(part.value,{stream:true}); }
    text+=decoder.decode();
  } catch(error) { try { await reader.cancel(); } catch { /* stream already aborted */ } throw error; }
  finally { reader.releaseLock(); }
  let data; try { data=JSON.parse(text); } catch { throw new Error('El servicio devolvió una respuesta no válida.'); }
  if (!response.ok || data?.ok!==true) throw new Error(response.status===401 ? 'Inicia sesión con tu cuenta para acceder a tu entorno privado.' : response.status===403 ? 'Tu sesión no permite abrir este servicio. Comprueba tu acceso.' : response.status===429 ? 'Espera un momento antes de comprobar la conexión otra vez.' : 'No se pudo comprobar el servicio. Inténtalo de nuevo.');
  if(typeof data.configured!=='boolean'||typeof data.ready!=='boolean'||(data.ready&&(!data.configured||!/^[a-f0-9]{32}$/.test(data.workspaceId||'')))) throw new Error('El servicio devolvió una respuesta no válida.');
  return {configured:data.configured,ready:data.ready,workspaceId:data.ready?data.workspaceId:null};
}
