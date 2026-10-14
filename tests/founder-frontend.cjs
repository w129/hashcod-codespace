const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const path=require('node:path');
function mount(offer){
  const nodes=new Map();
  const getElementById=id=>nodes.get(id)||nodes.set(id,{id,textContent:'',hidden:false,disabled:false,value:'',handlers:{},addEventListener(event,handler){this.handlers[event]=handler;},reportValidity(){return true;}}).get(id);
  const context={document:{getElementById,addEventListener(){}},location:{search:'?utm_source=instagram',assign(){}},URLSearchParams,URL,setInterval(){},window:{},fetch:async()=>({ok:true,json:async()=>({ok:true,csrfToken:'test-only',offer})})};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../components/fundador/fundador.js'),'utf8'),context);
  return nodes;
}
(async()=>{
  const valid=mount({used:7,total:50,open:true,available:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(valid.get('occupied').textContent,'7');
  assert.equal(valid.get('pay').disabled,false);
  const invalid=mount({used:51,total:50,open:true,available:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(invalid.get('pay').disabled,true);
  assert.match(invalid.get('availability').textContent,/No se pudo/);
  const full=mount({used:50,total:50,open:true,available:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(full.get('purchase-status').textContent,/US\$20/);
  console.log('PASS: contador del servidor, cupo inválido bloqueado, plan normal al agotarse plazas.');
})();
