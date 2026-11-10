import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

const MAX_INPUT=8*1024*1024, MAX_OUTPUT=2*1024*1024, MAX_CACHE=16*1024*1024;
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
function validOutput(bytes:Uint8Array):boolean {
  const out=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return out.length>=33&&out.length<=MAX_OUTPUT&&out.subarray(0,8).equals(PNG)
    &&out.toString('ascii',12,16)==='IHDR'&&out.readUInt32BE(8)===13
    &&out.readUInt32BE(16)>0&&out.readUInt32BE(16)<=768&&out.readUInt32BE(20)>0&&out.readUInt32BE(20)<=768;
}
type ApiFetch=(request:Request)=>Promise<Response>|Response;
type Resize=(bytes:Uint8Array,signal:AbortSignal)=>Promise<Uint8Array>;
type Options={resize?:Resize;binary?:string};

function fail(status:number,code:string):Response {
  return Response.json({ok:false,code,message:'No se pudo generar esta vista previa. Puedes descargar el archivo original.'},{status,headers:{'Cache-Control':'private, no-store'}});
}

async function bounded(response:Response,signal:AbortSignal):Promise<Uint8Array> {
  if(!response.ok||!response.body) {await response.body?.cancel();throw new Error('source_failed');}
  if(Number(response.headers.get('content-length')||0)>MAX_INPUT) {await response.body.cancel();throw new Error('source_large');}
  const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
  const abort=()=>{void reader.cancel().catch(()=>{});}; signal.addEventListener('abort',abort,{once:true});
  try {
    for(;;){if(signal.aborted)throw new Error('aborted');const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>MAX_INPUT)throw new Error('source_large');parts.push(part.value);}
    if(signal.aborted)throw new Error('aborted');
    const out=new Uint8Array(size);let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return out;
  } finally {signal.removeEventListener('abort',abort);try{await reader.cancel();}catch{/* upstream closed */}reader.releaseLock();}
}

/** Fixed executable and argument, bounded stdin/stdout, no shell or inherited provider secrets. */
export function resizeWithKornia(bytes:Uint8Array,signal:AbortSignal,binary='/app/hashcod-thumbnail'):Promise<Uint8Array> {
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new Error('aborted'));return;}
    const child=spawn(binary,['768'],{stdio:['pipe','pipe','ignore'],env:{RAYON_NUM_THREADS:'2'}});
    const parts:Buffer[]=[];let size=0,finished=false;
    const finish=(error?:Error,value?:Uint8Array)=>{if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(error){child.kill('SIGKILL');reject(error);}else resolve(value!);};
    const abort=()=>finish(new Error('aborted'));
    const timer=setTimeout(()=>finish(new Error('resize_timeout')),5000);
    signal.addEventListener('abort',abort,{once:true});
    child.on('error',()=>finish(new Error('resize_unavailable')));
    child.stdin.on('error',()=>{/* close/error event decides the result; EPIPE is not success */});
    child.stdout.on('data',(part:Buffer)=>{size+=part.length;if(size>MAX_OUTPUT){finish(new Error('output_large'));return;}parts.push(part);});
    child.on('close',code=>{
      if(finished)return;
      if(code!==0){finish(new Error('invalid_image'));return;}
      const out=Buffer.concat(parts,size);
      if(!validOutput(out)){finish(new Error('invalid_output'));return;}
      finish(undefined,out);
    });
    child.stdin.end(bytes);
  });
}

/** One processor/cache per private owner instance. Original resource bytes are never written back. */
export function createKorniaPreview(apiFetch:ApiFetch,options:Options={}) {
  const resize=options.resize||((data:Uint8Array,signal:AbortSignal)=>resizeWithKornia(data,signal,options.binary));
  const cache=new Map<string,{bytes:Uint8Array,type:string}>();let cacheBytes=0,active=false;
  return async(request:Request):Promise<Response|null>=>{
    const url=new URL(request.url),flags=url.searchParams.getAll('hashcod_thumbnail');
    if(flags.length===0)return null;
    if(request.method!=='GET'||flags.length!==1||flags[0]!=='768'||!/^\/api\/clouds\/(aws|azure|gcp)\/services\/storage\/resources\/[^/]+\/object$/.test(url.pathname))return fail(400,'invalid_preview');
    if(active)return fail(429,'preview_busy');
    active=true;
    const controller=new AbortController(),abort=()=>controller.abort();request.signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,18000);
    if(request.signal.aborted)controller.abort();
    url.searchParams.delete('hashcod_thumbnail');
    const work=async()=>{
      const source=await apiFetch(new Request(url,{method:'GET',headers:request.headers,signal:controller.signal}));
      const input=await bounded(source,controller.signal);
      const original=Buffer.from(input.buffer,input.byteOffset,input.byteLength);
      if(!original.subarray(0,8).equals(PNG)&&!(original[0]===255&&original[1]===216&&original[2]===255))throw new Error('invalid_image');
      const key=createHash('sha256').update(input).digest('hex');
      let result=cache.get(key);
      if(result){cache.delete(key);cache.set(key,result);}
      else {
        const thumbnail=await resize(input,controller.signal);
        if(controller.signal.aborted)throw new Error('aborted');
        if(!validOutput(thumbnail))throw new Error('invalid_output');
        result={bytes:thumbnail,type:'image/png'};
        while(cache.size>=16||cacheBytes+result.bytes.length>MAX_CACHE){const first=cache.keys().next().value;if(first===undefined)break;cacheBytes-=cache.get(first)!.bytes.length;cache.delete(first);}
        cache.set(key,result);cacheBytes+=result.bytes.length;
      }
      return new Response(new Uint8Array(result.bytes),{headers:{'Content-Type':result.type,'Content-Disposition':'inline','X-Hashcod-Thumbnail':'1','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    };
    let abortListener:(()=>void)|undefined;
    const aborted=new Promise<Response>((_,reject)=>{abortListener=()=>reject(new Error('aborted'));controller.signal.addEventListener('abort',abortListener,{once:true});if(controller.signal.aborted)reject(new Error('aborted'));});
    // If an upstream SDK ignores cancellation, retain the busy slot until it settles: no unbounded orphan work.
    const job=work().finally(()=>{active=false;});
    try{return await Promise.race([job,aborted]);}
    catch(error){return fail(controller.signal.aborted?504:error instanceof Error&&error.message==='source_large'?413:422,controller.signal.aborted?'preview_timeout':'preview_unavailable');}
    finally {clearTimeout(timer);request.signal.removeEventListener('abort',abort);if(abortListener)controller.signal.removeEventListener('abort',abortListener);}
  };
}

