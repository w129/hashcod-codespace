(function(){
'use strict';
/* Barra de IA de la página de comienzo: los botones de las IA (Claude, ChatGPT, Gemini, Mistral, DeepSeek, Grok, Meta AI,
 * Perplexity, Qwen y Copilot), redondos y en vertical sobre la línea que divide el panel del menú (izquierda) del de Hashcod Command
 * (centro): pegados a su borde derecho, de arriba a abajo, empezando debajo de la fila de Hashcod Command (a su altura el botón
 * «Hashcod Command» llega casi a la línea). Logos originales de cada marca (SVG de LobeHub Icons, MIT, en components/ai-orbit/).
 * Patrón de dock vertical de Watermelon UI / Magic UI adaptado: cápsula, botones redondos, nombre a la derecha al pasar o enfocar,
 * flechas para recorrerlos. Todavía no abren nada: al elegir uno queda marcado y se avisa con «hashcod:ai-orbit» (detail: {id,
 * name, selected}). Si la pantalla es baja, los botones se achican; si aun así no caben, la barra no aparece. */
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
var BTN_MAX=34,BTN_MIN=26,GAP=6,PAD=6,HEAD=22,EDGE=14;
var script=document.currentScript;
var base=(script&&script.src?script.src.replace(/[^/]*$/,''):'/components/')+'ai-orbit/';
var root=null,tip=null,buttons=[],selected=null,raf=0;

function el(tag,cls,attrs){var n=document.createElement(tag);if(cls)n.className=cls;if(attrs)for(var k in attrs)n.setAttribute(k,attrs[k]);return n;}

function build(){
  root=el('nav','hc-ai-orbit',{'aria-label':'Inteligencias artificiales','data-ready':'false'});
  var head=el('span','hc-ai-orbit__head',{'aria-hidden':'true'});
  head.textContent='IA';
  var list=el('div','hc-ai-orbit__list');
  AIS.forEach(function(ai,i){
    var b=el('button','hc-ai-orbit__item',{type:'button','data-ai':ai.id,'aria-label':ai.name+' ('+ai.by+')','aria-pressed':'false',tabindex:i===0?'0':'-1'});
    b.appendChild(el('img','',{src:base+ai.id+'.svg',alt:'',width:'20',height:'20',draggable:'false',decoding:'async'}));
    b.addEventListener('pointerenter',function(){show(ai,b);});
    b.addEventListener('focus',function(){show(ai,b);});
    b.addEventListener('pointerleave',function(){if(document.activeElement!==b)show(null);});
    b.addEventListener('blur',function(){show(null);});
    b.addEventListener('click',function(){choose(ai,b);});
    buttons.push(b);list.appendChild(b);
  });
  list.addEventListener('keydown',onKey);
  root.appendChild(head);root.appendChild(list);
  tip=el('div','hc-ai-orbit__tip',{role:'status','aria-live':'polite'});
  document.body.appendChild(root);document.body.appendChild(tip);
}

/* El nombre aparece a la derecha del botón (como las etiquetas de un dock). */
function show(ai,btn){
  if(!ai){tip.classList.remove('is-visible');return;}
  tip.textContent='';
  var b=el('b');b.textContent=ai.name;var s=el('span');s.textContent=ai.by;
  tip.appendChild(b);tip.appendChild(s);
  if(selected&&selected.id===ai.id){var m=el('i');m.textContent='Elegida';tip.appendChild(m);}
  var r=btn.getBoundingClientRect();
  tip.style.left=Math.round(r.right+10)+'px';
  tip.style.top=Math.round(r.top+r.height/2)+'px';
  tip.classList.add('is-visible');
}

function choose(ai,btn){
  selected=selected&&selected.id===ai.id?null:ai;
  buttons.forEach(function(b){b.setAttribute('aria-pressed',String(!!selected&&b===btn));});
  show(ai,btn);
  try{window.dispatchEvent(new CustomEvent('hashcod:ai-orbit',{detail:{id:ai.id,name:ai.name,selected:!!selected}}));}catch(_){}
}

/* ↑/↓ (y ←/→), Inicio/Fin recorren la barra; un solo botón en el orden de tabulación. */
function onKey(e){
  var i=buttons.indexOf(document.activeElement);
  if(i<0)return;
  var n=buttons.length,next=null;
  if(e.key==='ArrowDown'||e.key==='ArrowRight')next=(i+1)%n;
  else if(e.key==='ArrowUp'||e.key==='ArrowLeft')next=(i-1+n)%n;
  else if(e.key==='Home')next=0;
  else if(e.key==='End')next=n-1;
  if(next===null)return;
  e.preventDefault();
  buttons[i].setAttribute('tabindex','-1');buttons[next].setAttribute('tabindex','0');buttons[next].focus();
}

function hide(){root.setAttribute('data-ready','false');tip.classList.remove('is-visible');}

/* Sobre la línea de división: el borde derecho del panel del menú (su barra de desplazamiento), de arriba a abajo. */
function place(){
  raf=0;
  var stage=document.getElementById('d5FirstBranchedMenuStage');
  if(!stage||window.innerWidth<900){hide();return;}
  var s=stage.getBoundingClientRect();
  if(s.width<40||getComputedStyle(stage).display==='none'){hide();return;}
  var top=s.top+EDGE,bottom=Math.min(s.bottom,window.innerHeight)-EDGE;
  var row=document.querySelector('.hashcod-empty-state-actions-row');
  if(row){var r=row.getBoundingClientRect();if(r.height&&r.left<s.right+BTN_MAX+2*PAD+8&&r.bottom>top)top=r.bottom+EDGE;}
  var n=AIS.length,room=bottom-top-HEAD-2*PAD;
  var btn=Math.min(BTN_MAX,Math.floor((room-(n-1)*GAP)/n));
  if(btn<BTN_MIN){hide();return;}
  root.style.setProperty('--hc-ai-btn',btn+'px');
  root.style.left=Math.round(s.right+4)+'px';
  root.style.top=Math.round(top)+'px';
  root.setAttribute('data-ready','true');
}
function schedule(){if(!raf)raf=window.requestAnimationFrame(place);}

function start(){
  if(!document.getElementById('d5FirstBranchedMenuStage'))return false;
  build();
  window.addEventListener('resize',schedule);
  window.addEventListener('scroll',function(){tip.classList.remove('is-visible');schedule();},true);
  if('ResizeObserver' in window){var ro=new ResizeObserver(schedule);['d5FirstBranchedMenuStage','d5CenterEmptyStateStage'].forEach(function(id){var n=document.getElementById(id);if(n)ro.observe(n);});}
  /* La fila de Hashcod Command llega después (React): se reacomoda mientras se arma la página. */
  var tries=0,t=window.setInterval(function(){schedule();if(++tries>40)window.clearInterval(t);},250);
  schedule();
  return true;
}
function boot(){var tries=0;(function wait(){if(start()||++tries>60)return;window.setTimeout(wait,250);})();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();

window.HashcodAiOrbit={list:function(){return AIS.map(function(a){return a.id;});},selected:function(){return selected&&selected.id;},place:place};
})();
