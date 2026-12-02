(function(){
'use strict';
/* Barra de IA de la página de comienzo: los botones de las IA (Claude, ChatGPT, Gemini, Mistral, DeepSeek, Grok, Meta AI,
 * Perplexity, Qwen y Copilot), redondos y en vertical sobre la línea que divide el panel del menú (izquierda) del de Hashcod Command
 * (centro): centrados en esa línea, de arriba (a la altura de los logos de Hashcod Codespace / OpencriptG) hacia abajo. Si la fila de
 * Hashcod Command llega hasta la línea, se le limita el ancho (sigue centrada y se reparte en dos renglones, como ya hace) para que
 * empiece después de la barra. Logos originales de cada marca (SVG de LobeHub Icons, MIT, en components/ai-orbit/).
 * Patrón de dock vertical de Watermelon UI / Magic UI adaptado: cápsula, botones redondos, nombre a la derecha al pasar o enfocar,
 * flechas para recorrerlos. Al tocar uno se abre su chat (first-screen-branched-menu-build/ai-chat/AiChat.jsx, docs/AI_CHAT.md):
 * se avisa con «hashcod:ai-orbit» (detail: {id, name, selected}) y el chat responde con «hashcod:ai-chat» (detail: {open}) para
 * marcar el botón de la IA abierta. Si la pantalla es baja, los botones se achican; si aun así no caben, la barra no aparece. */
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
var BTN_MAX=34,BTN_MIN=26,GAP=6,PAD=6,HEAD=22,EDGE=14,ROW_GAP=12;
var script=document.currentScript;
var base=(script&&script.src?script.src.replace(/[^/]*$/,''):'/components/')+'ai-orbit/';
var root=null,tip=null,buttons=[],selected=null,raf=0,lastVW=0;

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

function mark(id){
  selected=null;
  AIS.forEach(function(a){if(a.id===id)selected=a;});
  buttons.forEach(function(b){b.setAttribute('aria-pressed',String(!!selected&&b.getAttribute('data-ai')===selected.id));});
}
function choose(ai,btn){
  mark(ai.id);
  show(ai,btn);
  try{window.dispatchEvent(new CustomEvent('hashcod:ai-orbit',{detail:{id:ai.id,name:ai.name,selected:true}}));}catch(_){}
}
/* El chat avisa cuál está abierto (o ninguno, al cerrarse). */
window.addEventListener('hashcod:ai-chat',function(e){if(!buttons.length)return;mark(e.detail&&e.detail.open);tip.classList.remove('is-visible');});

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

function hide(){root.setAttribute('data-ready','false');tip.classList.remove('is-visible');document.body.classList.remove('hc-ai-rail-on');document.documentElement.style.removeProperty('--hc-ai-row-max');document.documentElement.style.removeProperty('--hc-ai-row-shift');}

/* Sobre la línea de división (el borde derecho del panel del menú, su barra de desplazamiento), centrada en ella, desde la altura de
   los logos de arriba hacia abajo. */
function place(){
  raf=0;
  var stage=document.getElementById('d5FirstBranchedMenuStage');
  if(!stage||window.innerWidth<900){hide();return;}
  var s=stage.getBoundingClientRect();
  if(s.width<40||getComputedStyle(stage).display==='none'){hide();return;}
  var logo=document.querySelector('#d5BrandHero img, #d5BrandHero');
  var lr=logo&&logo.getBoundingClientRect();
  var top=lr&&lr.height?Math.max(s.top+EDGE,lr.top):s.top+EDGE,bottom=Math.min(s.bottom,window.innerHeight)-EDGE;
  var n=AIS.length,room=bottom-top-HEAD-2*PAD;
  var btn=Math.min(BTN_MAX,Math.floor((room-(n-1)*GAP)/n));
  if(btn<BTN_MIN){hide();return;}
  var width=btn+2*PAD+2,left=Math.round(s.right-width/2);
  root.style.setProperty('--hc-ai-btn',btn+'px');
  root.style.left=left+'px';
  root.style.top=Math.round(top)+'px';
  root.setAttribute('data-ready','true');
  document.body.classList.add('hc-ai-rail-on');
  /* La fila de Hashcod Command va centrada en el contenido. Si llegaría a la barra, primero se corre a la derecha lo justo (sigue en un
     renglón) mientras quepa antes de la columna de la derecha (el mouse de teclado); solo si no cabe se le limita el ancho y se reparte
     en dos renglones, centrada. */
  var row=document.querySelector('.hashcod-empty-state-actions-row');
  if(row){
    var css=document.documentElement.style;
    /* Se mide a su ancho natural solo cuando cambia el ancho de la ventana (así no rebota entre una medida y otra). */
    if(window.innerWidth!==lastVW){css.removeProperty('--hc-ai-row-max');css.removeProperty('--hc-ai-row-shift');lastVW=window.innerWidth;}
    var shifted=parseFloat(css.getPropertyValue('--hc-ai-row-shift'))||0;
    var r=row.getBoundingClientRect(),safe=left+width+ROW_GAP,nl=r.left-shifted,nr=r.right-shifted,center=nl+r.width/2;
    var limit=window.innerWidth-16,kb=document.querySelector('.hkm'),kr=kb&&kb.getBoundingClientRect();
    if(kr&&kr.width&&kr.left>center)limit=Math.min(limit,kr.left-ROW_GAP);
    if(!r.width||nl>=safe-.5){css.removeProperty('--hc-ai-row-shift');}
    else if(!css.getPropertyValue('--hc-ai-row-max')&&nr+(safe-nl)<=limit){css.setProperty('--hc-ai-row-shift',Math.ceil(safe-nl)+'px');}
    else{css.removeProperty('--hc-ai-row-shift');css.setProperty('--hc-ai-row-max',Math.floor(2*(center-safe))+'px');}
  }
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
