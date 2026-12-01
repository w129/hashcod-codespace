const article=document.getElementById('hfm-document'),root=document.getElementById('hfm-view');
const token=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
async function open(){
 if(!/^[a-f0-9]{48}$/.test(token))throw Error('El QR no es válido.');
 const response=await fetch('/api/hfm-qr',{method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({action:'read',token})});
 const data=await response.json();
 if(!response.ok||!data.ok)throw Error(data.error||'El QR ha vencido.');
 const doc=data.document;
 document.getElementById('hfm-name').textContent=doc.name;
 root.classList.toggle('is-dark',doc.dark===true);
 document.body.classList.toggle('is-dark',doc.dark===true);
 const {core}=await import('/components/code-editor/bundle-entry.js?v=20261201-hfm-graphify-source1');
 article.innerHTML=await core.tools.renderMarkdown(doc.doc,{readOnly:true});
 article.addEventListener('click',e=>{
  const toggle=e.target.closest('button.hmt-toggle[data-trace-action="toggle"]');
  if(!toggle||!article.contains(toggle))return;
  const row=toggle.closest('.hmt-row[data-trace-block]');if(!row)return;
  const expanded=toggle.getAttribute('aria-expanded')!=='true';
  toggle.setAttribute('aria-expanded',String(expanded));
  for(const child of row.children)if(child.matches('.hmt-body,.hmt-more'))child.hidden=!expanded;
 });
}
open().catch(error=>{article.textContent=error.message||'No se pudo abrir el documento.';});
