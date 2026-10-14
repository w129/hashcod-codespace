'use strict';
(() => {
  const form=document.getElementById('login'), status=document.getElementById('status'), button=document.getElementById('login-button');
  let csrf='';
  fetch('/api/fundador',{cache:'no-store',credentials:'same-origin'}).then(r=>r.json()).then(r=>{if(!r.ok || typeof r.csrfToken!=='string')throw new Error();csrf=r.csrfToken;button.disabled=false;status.textContent='';}).catch(()=>{status.textContent='No se pudo conectar. Recarga para intentarlo de nuevo.';});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(!form.reportValidity()||button.disabled)return;button.disabled=true;
    try{const response=await fetch('/api/fundador',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({action:'auth',key:document.getElementById('key').value})});document.getElementById('key').value='';const result=await response.json().catch(()=>null);if(!response.ok||!result?.ok)throw new Error(result?.error||'No se pudo validar el acceso administrativo.');location.assign('/fundador/admin');}
    catch(error){status.textContent=error.message;button.disabled=false;}
  });
})();
