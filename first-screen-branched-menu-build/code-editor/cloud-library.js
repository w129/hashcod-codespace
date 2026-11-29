// No credentials or account IDs are sent in the payload; the server resolves the signed session.
const URL='/api/code-editor-library';
export const newCloudId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
export function cloudSnapshot(f){return JSON.stringify([f.name,f.doc,f.highlighted||[]]);}
export async function cloudRequest(method='GET',body,id){
 const headers={'Accept':'application/json','X-Requested-With':'XMLHttpRequest'};
 const options={method,credentials:'same-origin',cache:'no-store',headers};
 if(method==='POST'){headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
 const res=await fetch(URL+(id?'?id='+encodeURIComponent(id):''),options);
 let data;try{data=await res.json();}catch{throw new Error('No se pudo conectar al almacenamiento de la cuenta.');}
 if(!res.ok||!data?.ok)throw new Error(data?.error||'No se pudo completar el guardado.');
 return data;
}
