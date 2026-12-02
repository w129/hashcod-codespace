(function(){
'use strict';
/* Órbita de IA de la página de comienzo: un círculo con los botones de las IA (Claude, ChatGPT, Gemini, Mistral, DeepSeek, Grok,
 * Meta AI, Perplexity, Qwen y Copilot) en la franja que separa el panel del menú (izquierda) del de Hashcod Command (centro).
 * Logos originales de cada marca (SVG de LobeHub Icons, MIT, en components/ai-orbit/). Patrón «orbiting circles» de Watermelon UI y
 * Magic UI adaptado: botones fijos sobre el círculo (nada se mueve bajo el puntero), nombre de la IA debajo al pasar o enfocar,
 * flechas para recorrerlos. Todavía no abren nada: al elegir uno queda marcado y se avisa con el evento «hashcod:ai-orbit»
 * (detail: {id, name}) para conectarlo después. Se coloca solo donde hay hueco; si no cabe, se achica y si tampoco, se oculta. */
if(window.__hashcodAiOrbit)return;
window.__hashcodAiOrbit=true;

var AIS=[
  {id:'claude',name:'Claude',by:'Anthropic'},
  {id:'chatgpt',name:'ChatGPT',by:'OpenAI'},
  {id:'gemini',name:'Gemini',by:'Google'},
  {id:'mistral',name:'Mistral',by:'Mistral AI'},
  {id:'deepseek',name:'DeepSeek',by:'DeepSeek'},
  {id:'grok',name:'Grok',by:'xAI'},
  {id:'meta',name:'Meta AI',by:'Meta · Llama'},
  {id:'perplexity',name:'Perplexity',by:'Perplexity AI'},
  {id:'qwen',name:'Qwen',by:'Alibaba Cloud'},
  {id:'copilot',name:'Copilot',by:'Microsoft'}
];
var SIZE=176,MIN_SCALE=.62,GAP=14;
var script=document.currentScript;
var base=(script&&script.src?script.src.replace(/[^/]*$/,''):'/components/')+'ai-orbit/';
var root=null,caption=null,buttons=[],selected=null,raf=0;

function el(tag,cls,attrs){var n=document.createElement(tag);if(cls)n.className=cls;if(attrs)for(var k in attrs)n.setAttribute(k,attrs[k]);return n;}

function build(){
  root=el('nav','hc-ai-orbit',{'aria-label':'Inteligencias artificiales','data-ready':'false'});
  var ring=el('div','hc-ai-orbit__ring');
  var track=el('span','hc-ai-orbit__track',{'aria-hidden':'true'});
  var hub=el('span','hc-ai-orbit__hub',{'aria-hidden':'true'});
  hub.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none"><path d="M12 3.5l1.9 5.1a2 2 0 0 0 1.2 1.2L20.5 12l-5.4 2.2a2 2 0 0 0-1.2 1.2L12 20.5l-1.9-5.1a2 2 0 0 0-1.2-1.2L3.5 12l5.4-2.2a2 2 0 0 0 1.2-1.2z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg><b>IA</b>';
  ring.appendChild(track);ring.appendChild(hub);
  AIS.forEach(function(ai,i){
    var a=-90+i*360/AIS.length,b=el('button','hc-ai-orbit__item',{type:'button','data-ai':ai.id,'aria-label':ai.name+' ('+ai.by+')','aria-pressed':'false',tabindex:i===0?'0':'-1'});
    b.style.setProperty('--a',a+'deg');
    var img=el('img','',{src:base+ai.id+'.svg',alt:'',width:'20',height:'20',draggable:'false',decoding:'async'});
    b.appendChild(img);
    b.addEventListener('pointerenter',function(){show(ai);});
    b.addEventListener('focus',function(){show(ai);});
    b.addEventListener('pointerleave',function(){show(null);});
    b.addEventListener('blur',function(){show(null);});
    b.addEventListener('click',function(){choose(ai,b);});
    buttons.push(b);ring.appendChild(b);
  });
  ring.addEventListener('keydown',onKey);
  caption=el('p','hc-ai-orbit__caption',{'aria-live':'polite'});
  root.appendChild(ring);root.appendChild(caption);
  show(null);
  document.body.appendChild(root);
}

function show(ai){
  var cur=ai||selected;
  caption.textContent='';
  if(!cur){caption.appendChild(document.createTextNode('Elige una IA'));caption.classList.remove('is-named');return;}
  var b=el('b');b.textContent=cur.name;var s=el('span');s.textContent=cur.by;
  caption.appendChild(b);caption.appendChild(s);caption.classList.add('is-named');
}

function choose(ai,btn){
  selected=selected&&selected.id===ai.id?null:ai;
  buttons.forEach(function(b){b.setAttribute('aria-pressed',String(!!selected&&b===btn));});
  show(selected);
  try{window.dispatchEvent(new CustomEvent('hashcod:ai-orbit',{detail:{id:ai.id,name:ai.name,selected:!!selected}}));}catch(_){}
}

/* Flechas y Inicio/Fin recorren el círculo (un solo botón en el orden de tabulación). */
function onKey(e){
  var i=buttons.indexOf(document.activeElement);
  if(i<0)return;
  var n=buttons.length,next=null;
  if(e.key==='ArrowRight'||e.key==='ArrowDown')next=(i+1)%n;
  else if(e.key==='ArrowLeft'||e.key==='ArrowUp')next=(i-1+n)%n;
  else if(e.key==='Home')next=0;
  else if(e.key==='End')next=n-1;
  if(next===null)return;
  e.preventDefault();
  buttons[i].setAttribute('tabindex','-1');buttons[next].setAttribute('tabindex','0');buttons[next].focus();
}

/* En la franja: entre el borde derecho del panel del menú y el contenido central, debajo de la fila de Hashcod Command. */
function place(){
  raf=0;
  var stage=document.getElementById('d5FirstBranchedMenuStage');
  var center=document.getElementById('d5CenterEmptyStateStage');
  if(!stage||!center||window.innerWidth<900){root.setAttribute('data-ready','false');return;}
  var s=stage.getBoundingClientRect(),c=center.getBoundingClientRect();
  if(s.width<40||getComputedStyle(stage).display==='none'){root.setAttribute('data-ready','false');return;}
  var left=s.right,right=c.left;
  var row=document.querySelector('.hashcod-empty-state-actions-row');
  var top=Math.max(16,(window.innerHeight-SIZE-40)/2);
  if(row){var r=row.getBoundingClientRect();if(r.height&&r.left<right&&r.right>left)top=Math.max(top,r.bottom+18);}
  var room=right-left-2*GAP,scale=Math.min(1,room/SIZE);
  if(scale<MIN_SCALE||top+SIZE*scale+30>window.innerHeight){root.setAttribute('data-ready','false');return;}
  root.style.setProperty('--hc-ai-scale',scale.toFixed(3));
  root.style.left=Math.round(left+(right-left)/2-SIZE*scale/2)+'px';
  root.style.top=Math.round(top)+'px';
  root.setAttribute('data-ready','true');
}
function schedule(){if(!raf)raf=window.requestAnimationFrame(place);}

function start(){
  if(!document.getElementById('d5FirstBranchedMenuStage'))return false;
  build();
  window.addEventListener('resize',schedule);
  window.addEventListener('scroll',schedule,true);
  if('ResizeObserver' in window){var ro=new ResizeObserver(schedule);['d5FirstBranchedMenuStage','d5CenterEmptyStateStage'].forEach(function(id){var n=document.getElementById(id);if(n)ro.observe(n);});}
  /* La fila de Hashcod Command y el contenido central llegan después (React): se reacomoda mientras se arma la página. */
  var tries=0,t=window.setInterval(function(){schedule();if(++tries>40)window.clearInterval(t);},250);
  schedule();
  return true;
}
function boot(){var tries=0;(function wait(){if(start()||++tries>60)return;window.setTimeout(wait,250);})();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();

window.HashcodAiOrbit={list:function(){return AIS.map(function(a){return a.id;});},selected:function(){return selected&&selected.id;},place:place};
})();
