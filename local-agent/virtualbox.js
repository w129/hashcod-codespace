'use strict';
// Fixed operation allowlist, no shell, no paths or command strings from the browser.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const runFile=promisify(execFile);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function executable(){
  return process.platform==='win32'?path.join(process.env.ProgramFiles||'C:\\Program Files','Oracle','VirtualBox','VBoxManage.exe'):process.platform==='darwin'?'/Applications/VirtualBox.app/Contents/MacOS/VBoxManage':'/usr/bin/VBoxManage';
}
function parseList(text){return String(text).split(/\r?\n/).map(line=>/^"(.*)"\s+\{([0-9a-f-]{36})\}$/i.exec(line)).filter(m=>m&&uuid.test(m[2])).slice(0,100).map(m=>({name:m[1].slice(0,160),id:m[2]}));}
function makeVirtualBox({run=async args=>(await runFile(executable(),args,{shell:false,windowsHide:true,timeout:20000,maxBuffer:1024*1024})).stdout}={}){
 let busy=false;
 return async function request(body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw Error('invalid_request');
  if(busy)throw Error('busy');
  busy=true;
  try{
   const op=body.op;
   if(op==='list'){const all=parseList(await run(['list','vms']));const running=new Set(parseList(await run(['list','runningvms'])).map(x=>x.id));return {machines:all.map(x=>({...x,running:running.has(x.id)}))};}
   if(!uuid.test(body.id||''))throw Error('invalid_vm');
   const id=body.id.toLowerCase();
   const all=parseList(await run(['list','vms']));if(!all.some(x=>x.id.toLowerCase()===id))throw Error('unknown_vm');
   if(op==='start'){await run(['startvm',id,'--type','gui']);return {};}
   const commands={pause:'pause',resume:'resume',reset:'reset',shutdown:'acpipowerbutton',save:'savestate'};
   if(Object.hasOwn(commands,op)){await run(['controlvm',id,commands[op]]);return {};}
   if(op==='capture'){
     const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'hashcod-vbox-'));
     try{const file=path.join(tmp,'screen.png');await run(['controlvm',id,'screenshotpng',file,'0']);const stat=await fs.stat(file);if(stat.size>6*1024*1024)throw Error('capture_too_large');const bytes=await fs.readFile(file);if(bytes.length<8||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('invalid_capture');return {image:'data:image/png;base64,'+bytes.toString('base64')};}
     finally{await fs.rm(tmp,{recursive:true,force:true});}
   }
   throw Error('unsupported_operation');
  }finally{busy=false;}
 };
}
module.exports={makeVirtualBox,parseList};
