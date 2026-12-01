// HFM repository directive. Only public, canonical GitHub repository URLs are accepted.
export function parseRepoLink(value){
 const m=/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/?$/i.exec(String(value||'').trim());
 if(!m)return null;
 const owner=m[1],repo=m[2].replace(/\.git$/i,'');
 if(!repo||repo==='.'||repo==='..'||(owner==='owner'&&repo==='repository'))return null;
 return {owner,repo,url:'https://github.com/'+owner+'/'+repo};
}
const cache=new Map();
export async function repoData(ref,request=globalThis.fetch){
 const key=(ref.owner+'/'+ref.repo).toLowerCase(),now=Date.now();
 const cached=cache.get(key);
 if(cached&&cached.until>now)return cached.promise;
 const promise=(async()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  try{
   const res=await request('https://api.github.com/repos/'+encodeURIComponent(ref.owner)+'/'+encodeURIComponent(ref.repo),{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal,headers:{Accept:'application/vnd.github+json'}});
   if(!res.ok)return null;
   const d=await res.json();
   if(!d||d.private||typeof d.full_name!=='string')return null;
   const text=(s,n)=>typeof s==='string'?s.slice(0,n):'';
   const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
   return {description:text(d.description,1000),language:text(d.language,60),stars:count(d.stargazers_count),forks:count(d.forks_count),license:text(d.license?.spdx_id==='NOASSERTION'?d.license?.name:d.license?.spdx_id,80),topics:Array.isArray(d.topics)?d.topics.slice(0,6).map(t=>text(t,50)).filter(Boolean):[],updated:text(d.updated_at,30),archived:d.archived===true,fork:d.fork===true};
  }catch{return null;}finally{clearTimeout(timer);}
 })();
 cache.set(key,{promise,until:now+3600000});
 if(cache.size>128)cache.delete(cache.keys().next().value);
 promise.then(data=>{if(!data&&cache.get(key)?.promise===promise)cache.set(key,{promise,until:Date.now()+30000});});
 return promise;
}
const glyphs={github:'M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.87c-2.78.61-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02A9.6 9.6 0 0 1 12 6.83c.85 0 1.71.12 2.51.34 1.91-1.3 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z',star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',fork:'M6 3v5a6 6 0 0 0 6 6v7m6-18v5a6 6 0 0 1-6 6M3 3h6M15 3h6M9 21h6',license:'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',external:'M13 4h7v7m0-7-9 9M20 14v6H4V4h6'};
function icon(key){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('width','16');svg.setAttribute('height','16');
 p.setAttribute('d',glyphs[key]);p.setAttribute('fill',key==='github'?'currentColor':'none');if(key!=='github'){p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.6');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');}svg.append(p);return svg;
}
function el(tag,cls,text){const n=document.createElement(tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;}
const languageColors={TypeScript:'blue',JavaScript:'yellow',Python:'blue',Java:'orange',C:'gray','C++':'pink',Rust:'orange',Go:'cyan',HTML:'orange',CSS:'purple',Ruby:'red',PHP:'purple'};
function card(ref,d){
 const a=el('a','hce-repo-card');a.href=ref.url;a.target='_blank';a.rel='noopener noreferrer nofollow';
 const h=el('div','hce-repo-head');h.append(icon('github'),el('strong','hce-repo-name',ref.owner+'/'+ref.repo),icon('external'));a.append(h);
 if(!d){a.append(el('div','hce-repo-desc','Información no disponible. Abrir repositorio en GitHub.'));return a;}
 if(d.archived||d.fork){const status=el('div','hce-repo-topics');if(d.archived)status.append(el('span','hce-repo-topic','Archivado'));if(d.fork)status.append(el('span','hce-repo-topic','Fork'));a.append(status);}
 if(d.description)a.append(el('div','hce-repo-desc',d.description));
 if(d.topics.length){const tags=el('div','hce-repo-topics');for(const topic of d.topics)tags.append(el('span','hce-repo-topic',topic));a.append(tags);}
 const meta=el('div','hce-repo-meta');
 const metric=(kind,value,label)=>{const n=el('span','hce-repo-metric');n.title=label;n.append(icon(kind),document.createTextNode(value));meta.append(n);};
 if(d.language){const n=el('span','hce-repo-metric'),dot=el('i','hce-repo-dot is-'+(languageColors[d.language]||'gray'));n.append(dot,document.createTextNode(d.language));meta.append(n);}
 if(d.stars!==null)metric('star',d.stars.toLocaleString('es-DO'),'Estrellas');
 if(d.forks!==null)metric('fork',d.forks.toLocaleString('es-DO'),'Forks');
 if(d.license)metric('license',d.license,'Licencia');
 if(/^\d{4}-\d{2}-\d{2}T/.test(d.updated))meta.append(el('span','hce-repo-metric','Actualizado '+d.updated.slice(0,10)));
 a.append(meta);return a;
}
export async function decorateRepoCards(root){
 const blocks=[...root.querySelectorAll('pre > code.language-hashcod-repo')];
 // Only resolve a bounded number of distinct repos per document render.
 const unique=new Map();
 for(const code of blocks){
  const ref=parseRepoLink(code.textContent);
  if(!ref){code.parentElement.replaceWith(el('div','hce-repo-card hce-repo-empty','Pega un enlace válido de un repositorio público de GitHub.'));continue;}
  const key=ref.url.toLowerCase();
  if(!unique.has(key)&&unique.size<8)unique.set(key,repoData(ref));
 }
 await Promise.all(blocks.filter(code=>code.parentElement?.parentElement).map(async code=>{
  const ref=parseRepoLink(code.textContent);if(!ref)return;
  const data=await (unique.get(ref.url.toLowerCase())||null);
  code.parentElement.replaceWith(card(ref,data));
 }));
}
