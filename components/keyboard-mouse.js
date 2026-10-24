/* Mouse de teclado (Hashcod).
 *
 * Un puntero virtual que se mueve con las flechas del teclado, bloque a bloque (la página es una cuadrícula de bloques de 40 px; al llegar al borde de
 * la pantalla la página se desplaza un bloque, hacia el norte o el sur). Teclado dibujado a mano en tinta negra, bajo la mascota:
 *
 *   □ □ □ □ □      4 cuadritos = avance continuo ↑ ↓ ← →  (se encienden con DOBLE TOQUE de esa flecha y siguen solos);  5.º = parar
 *       ^
 *     < O >        O = clic (Enter o Espacio)
 *       v
 *
 * F2 activa / desactiva el mouse (o cualquier tecla dibujada, con ratón o dedo). Activo, las flechas no escriben ni desplazan; nunca actúa dentro de
 * un campo de texto. Cada tecla que se toca se sombrea en el teclado de la pantalla; los cuadritos de avance continuo quedan sombreados mientras dure.
 * Todo ocurre en el navegador del usuario: no se envía nada al servidor.
 */
(function(){
'use strict';
if(window.__hashcodKeyMouseLoaded)return;
window.__hashcodKeyMouseLoaded=true;

var BLOCK=40,TAP_MS=350,STEP_MS=130,FLASH_MS=180,NS='http://www.w3.org/2000/svg';
var NAMES=['up','down','left','right'];
var MOVES={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};
var DELTA={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
var LABEL={up:'arriba',down:'abajo',left:'a la izquierda',right:'a la derecha'};
var doc=document,win=window;
var active=false,col=0,row=0,auto=-1,timer=0,lastTap={},flashTimers={},seed=11,clipId=0;
var root,cell,cursor,caption,keys={};

/* ---------- dibujo a mano (trazos con ligera irregularidad, dos pasadas, como pluma) ---------- */
function rng(s){s=(s|0)||1;return function(){s^=s<<13;s^=s>>>17;s^=s<<5;return((s>>>0)%100000)/100000;};}
function f(n){return Math.round(n*10)/10;}
function j(r,a){return(r()-.5)*2*a;}
function rectPath(r){
  var a=4,b=36,d='';
  for(var p=0;p<2;p++){
    var o=p?1.5:.6;
    d+='M'+f(a-1.5+j(r,o))+' '+f(a+j(r,o))+'Q'+f(20+j(r,3))+' '+f(a+j(r,o*2))+' '+f(b+1.5+j(r,o))+' '+f(a+j(r,o));
    d+='M'+f(b+j(r,o))+' '+f(a-1.5+j(r,o))+'Q'+f(b+j(r,o*2))+' '+f(20+j(r,3))+' '+f(b+j(r,o))+' '+f(b+1.5+j(r,o));
    d+='M'+f(b+1.5+j(r,o))+' '+f(b+j(r,o))+'Q'+f(20+j(r,3))+' '+f(b+j(r,o*2))+' '+f(a-1.5+j(r,o))+' '+f(b+j(r,o));
    d+='M'+f(a+j(r,o))+' '+f(b+1.5+j(r,o))+'Q'+f(a+j(r,o*2))+' '+f(20+j(r,3))+' '+f(a+j(r,o))+' '+f(a-1.5+j(r,o));
  }
  return d;
}
function linePath(r,pts){
  var d='';
  for(var p=0;p<2;p++){
    for(var i=0;i<pts.length;i++)d+=(i?'L':'M')+f(pts[i][0]+j(r,.7))+' '+f(pts[i][1]+j(r,.7));
  }
  return d;
}
function circlePath(r,cx,cy,rad){
  var d='';
  for(var p=0;p<2;p++){
    var pts=[],n=14,start=r()*6.28;
    for(var i=0;i<n+2;i++){var t=start+i/n*6.283,k=rad+j(r,.9);pts.push([cx+Math.cos(t)*k,cy+Math.sin(t)*k]);}
    d+='M'+f((pts[0][0]+pts[1][0])/2)+' '+f((pts[0][1]+pts[1][1])/2);
    for(var q=1;q<pts.length-1;q++)d+='Q'+f(pts[q][0])+' '+f(pts[q][1])+' '+f((pts[q][0]+pts[q+1][0])/2)+' '+f((pts[q][1]+pts[q+1][1])/2);
  }
  return d;
}
function hatchPath(){
  var d='';
  for(var k=-40;k<=40;k+=4.2)d+='M'+k+' 40L'+(k+40)+' 0';
  return d;
}
var GLYPH={
  up:[[13,24],[20,15],[27,24]],down:[[13,16],[20,25],[27,16]],left:[[24,13],[15,20],[24,27]],right:[[16,13],[25,20],[16,27]]
};
function el(name,attrs,parent){
  var n=doc.createElementNS(NS,name);
  for(var k in attrs)n.setAttribute(k,attrs[k]);
  if(parent)parent.appendChild(n);
  return n;
}
function makeKey(id,label,glyph){
  var b=doc.createElement('button');
  b.type='button';b.className='hkm-key hkm-'+id;b.setAttribute('data-key',id);b.setAttribute('aria-label',label);b.title=label;
  var svg=el('svg',{viewBox:'0 0 40 40','aria-hidden':'true',focusable:'false'},b);
  var cid='hkm-c-'+(++clipId);
  var defs=el('defs',{},svg),clip=el('clipPath',{id:cid},defs);
  el('rect',{x:5,y:5,width:30,height:30},clip);
  var ink=el('path',{'class':'ink',d:hatchPath(),'clip-path':'url(#'+cid+')'},svg);
  var halo=glyph?el('path',{'class':'halo',fill:'none'},svg):null;
  var out=el('path',{'class':'o'},svg),gl=glyph?el('path',{'class':'g'},svg):null;
  function draw(){
    var r=rng(++seed*7919);
    out.setAttribute('d',rectPath(r));
    if(glyph){
      var d=glyph==='circle'?circlePath(r,20,20,7.5):linePath(r,GLYPH[glyph]);
      gl.setAttribute('d',d);halo.setAttribute('d',d);
    }
  }
  draw();
  b.addEventListener('pointerenter',function(){draw();});            /* al pasar el cursor se vuelve a dibujar el trazo */
  return b;
}
function makeCursor(){
  var svg=el('svg',{viewBox:'0 0 28 28',width:28,height:28,'aria-hidden':'true',focusable:'false'});
  var r=rng(424242);
  var pts=[[3,2],[3,21],[8,16.5],[11.5,24],[15,22.5],[11.7,15.3],[18,15.2],[3,2]];
  el('path',{d:linePath(r,pts),fill:'none',stroke:'#111','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round'},svg);
  el('path',{d:'M3.6 4.5L3.6 19 7.8 15.2 11.2 22.4 13.6 21.3 10.3 14.2 15.6 14.2Z',fill:'#fff',opacity:'.92'},svg).setAttribute('style','mix-blend-mode:normal');
  return svg;
}

/* ---------- puntero ---------- */
function grid(){
  var vw=win.innerWidth||doc.documentElement.clientWidth,vh=win.innerHeight||doc.documentElement.clientHeight;
  var cols=Math.max(1,Math.floor(vw/BLOCK)),rows=Math.max(1,Math.floor(vh/BLOCK));
  return{cols:cols,rows:rows,ox:Math.round((vw-cols*BLOCK)/2),oy:Math.round((vh-rows*BLOCK)/2)};
}
function clamp(){var g=grid();col=Math.min(g.cols-1,Math.max(0,col));row=Math.min(g.rows-1,Math.max(0,row));}
function point(){var g=grid();return{x:g.ox+col*BLOCK+BLOCK/2,y:g.oy+row*BLOCK+BLOCK/2};}
function place(){
  var g=grid(),x=g.ox+col*BLOCK,y=g.oy+row*BLOCK;
  cell.style.setProperty('--x',x+'px');cell.style.setProperty('--y',y+'px');
  cursor.style.setProperty('--x',(x+BLOCK/2)+'px');cursor.style.setProperty('--y',(y+BLOCK/2)+'px');
}
function elementAtPointer(){var p=point();return doc.elementFromPoint?doc.elementFromPoint(p.x,p.y):null;}
function scrollable(n){
  try{var s=win.getComputedStyle(n),o=s.overflowY;return(o==='auto'||o==='scroll'||o==='overlay')&&n.scrollHeight>n.clientHeight+1;}catch(e){return false;}
}
function scrollPage(dy){
  var n=elementAtPointer(),list=[];
  while(n&&n.nodeType===1&&n!==doc.body&&n!==doc.documentElement){if(scrollable(n))list.push(n);n=n.parentElement;}
  list.push(doc.scrollingElement||doc.documentElement);
  for(var i=0;i<list.length;i++){var s=list[i],before=s.scrollTop;s.scrollTop=before+dy;if(s.scrollTop!==before)return true;}
  return false;
}
function step(name){
  var g=grid(),d=DELTA[name],nc=col+d[0],nr=row+d[1];
  if(d[0]){if(nc<0||nc>=g.cols)return false;col=nc;place();return true;}
  if(nr>=0&&nr<g.rows){row=nr;place();return true;}
  return scrollPage(d[1]*BLOCK);                                       /* borde de la pantalla: la página se desplaza un bloque al norte o al sur */
}

/* ---------- teclado dibujado: sombreado ---------- */
function flashKey(id){
  var k=keys[id];if(!k)return;
  k.classList.add('is-down');clearTimeout(flashTimers[id]);
  flashTimers[id]=setTimeout(function(){k.classList.remove('is-down');},FLASH_MS);
}
function light(i,on){var k=keys['s'+(i+1)];if(k)k.classList.toggle('is-on',!!on);}
function say(text){caption.textContent=text;}

/* ---------- avance continuo ---------- */
function stopAuto(){
  clearTimeout(timer);timer=0;
  if(auto>=0){light(auto,false);auto=-1;}
}
function startAuto(i){
  stopAuto();auto=i;light(i,true);
  (function tick(){timer=setTimeout(function(){if(auto!==i)return;if(step(NAMES[i]))tick();else stopAuto();},STEP_MS);})();
}
function press(name){
  var now=Date.now(),prev=lastTap[name]||0;
  lastTap[name]=now;flashKey(name);
  if(auto>=0){stopAuto();return;}                                      /* un toque de cualquier flecha detiene el avance continuo */
  if(now-prev<=TAP_MS){lastTap[name]=0;startAuto(NAMES.indexOf(name));return;}   /* doble toque: se mantiene avanzando */
  step(name);
}

/* ---------- clic ---------- */
var INTERACTIVE='a[href],button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[role="option"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
function mouseInit(type,p,buttons){return{bubbles:true,cancelable:true,composed:true,view:win,clientX:p.x,clientY:p.y,screenX:p.x,screenY:p.y,button:0,buttons:buttons,detail:type==='click'?1:0};}
function clickAtPointer(){
  flashKey('center');
  var hit=elementAtPointer();
  if(!hit||root.contains(hit)){say('Nada que pulsar aquí');return;}
  var t=hit.closest?(hit.closest(INTERACTIVE)||hit):hit,p=point(),down=mouseInit('mousedown',p,1),up=mouseInit('mouseup',p,0);
  try{
    if(win.PointerEvent){
      t.dispatchEvent(new PointerEvent('pointerdown',Object.assign({pointerType:'mouse',isPrimary:true,pointerId:1},down)));
    }
    t.dispatchEvent(new MouseEvent('mousedown',down));
    if(t.focus)t.focus({preventScroll:true});
    if(win.PointerEvent){
      t.dispatchEvent(new PointerEvent('pointerup',Object.assign({pointerType:'mouse',isPrimary:true,pointerId:1},up)));
    }
    t.dispatchEvent(new MouseEvent('mouseup',up));
    t.dispatchEvent(new MouseEvent('click',mouseInit('click',p,0)));
  }catch(e){/* nunca rompe la página */}
}

/* ---------- activación y teclado físico ---------- */
function setActive(on){
  active=!!on;root.setAttribute('data-active',active?'true':'false');
  cell.hidden=cursor.hidden=!active;
  if(!active){stopAuto();say('F2: activar mouse');}
  else{clamp();place();say('Flechas: mover · Enter: clic');}
  root.setAttribute('aria-label','Mouse de teclado, '+(active?'activado':'desactivado'));
}
function editable(t){
  if(!t||t.nodeType!==1)return false;
  var tag=t.tagName;
  if(tag==='TEXTAREA'||tag==='SELECT'||t.isContentEditable)return true;
  if(tag==='INPUT')return!/^(button|submit|reset|checkbox|radio|range|color|file|image)$/i.test(t.type||'text');
  return t.getAttribute&&t.getAttribute('role')==='textbox';
}
function onKey(e){
  if(e.key==='F2'&&!(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)){e.preventDefault();e.stopPropagation();setActive(!active);return;}
  if(!active||e.ctrlKey||e.altKey||e.metaKey)return;
  var t=e.target;
  if(editable(t)){if(e.key==='Escape'&&t.blur){t.blur();e.preventDefault();}return;}   /* en un campo de texto las flechas son del campo */
  var name=MOVES[e.key];
  if(name){
    e.preventDefault();e.stopPropagation();
    if(e.repeat){if(auto<0){flashKey(name);step(name);}}else press(name);
    return;
  }
  if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();if(!e.repeat)clickAtPointer();return;}
  if(e.key==='x'||e.key==='X'||(e.key==='Escape'&&auto>=0)){e.preventDefault();stopAuto();flashKey('stop');}
}

/* ---------- montaje ---------- */
function build(){
  root=doc.createElement('div');
  root.id='hashcodKeyMouse';root.className='hkm';root.hidden=true;root.setAttribute('role','group');
  root.setAttribute('data-active','false');root.setAttribute('aria-label','Mouse de teclado, desactivado');
  var top=doc.createElement('div');top.className='hkm-row5';
  NAMES.forEach(function(n,i){
    var k=makeKey('s'+(i+1),'Avance continuo '+LABEL[n]+' (doble toque en la flecha)',null);
    k.addEventListener('click',function(){if(!active)setActive(true);if(auto===i)stopAuto();else startAuto(i);flashKey('s'+(i+1));});
    keys['s'+(i+1)]=k;top.appendChild(k);
  });
  var stop=makeKey('s5','Parar el avance continuo',null);keys.stop=keys.s5=stop;
  stop.addEventListener('click',function(){if(!active)setActive(true);stopAuto();flashKey('stop');});
  top.appendChild(stop);
  var pad=doc.createElement('div');pad.className='hkm-pad';
  NAMES.forEach(function(n){
    var k=makeKey(n,'Mover un bloque '+LABEL[n],n);
    k.addEventListener('click',function(){if(!active){setActive(true);flashKey(n);return;}press(n);});
    keys[n]=k;
  });
  var center=makeKey('center','Clic en el puntero','circle');keys.center=center;
  center.addEventListener('click',function(){if(!active){setActive(true);return;}clickAtPointer();});
  [null,keys.up,null,keys.left,center,keys.right,null,keys.down,null].forEach(function(k){
    if(k)pad.appendChild(k);else{var s=doc.createElement('span');s.className='hkm-gap';s.setAttribute('aria-hidden','true');pad.appendChild(s);}
  });
  caption=doc.createElement('p');caption.className='hkm-cap';caption.setAttribute('role','status');caption.textContent='F2: activar mouse';
  var cloud=doc.createElement('button');
  cloud.type='button';cloud.id='hashcodCloudLauncher';cloud.className='hkm-cloud';
  cloud.setAttribute('aria-label','Abrir Hashcod Cloud');cloud.title='Hashcod Cloud';
  cloud.innerHTML='<svg viewBox="0 0 255 255" aria-hidden="true" focusable="false"><path d="M209.052,90.358c-10.854-35.799-43.671-60.366-81.553-60.366c-18.328,0-35.641,5.671-50.303,16.438c-5.288-1.066-10.679-1.605-16.072-1.605c-19.712,0-38.369,7.349-53.955,21.252l9.984,11.193c1.202-1.072,2.425-2.079,3.657-3.053c12.078-9.544,25.614-14.393,40.313-14.393c5.398,0,10.793,0.663,16.035,1.97l3.603,0.899l2.899-2.321c12.567-10.062,27.727-15.38,43.838-15.38c32.671,0,60.771,22.171,68.333,53.916l1.27,5.331l5.465,0.41c20.99,1.571,37.433,19.307,37.433,40.375c0,22.334-18.17,40.504-40.504,40.504h-24.058v-44.701h8.762v-15H70.8v15h8.762v44.701H64.306C37.118,185.528,15,163.409,15,136.221c0-28.633,21.122-52.823,46.124-52.823c14.289,0,27.556,7.14,35.487,19.1l12.5-8.291c-10.718-16.16-28.657-25.809-47.987-25.809c-10.664,0-20.914,3.087-29.985,8.858c-4.906,3.12-9.474,7.014-13.563,11.656C6.242,101.781,0,118.582,0,136.221c0,35.459,28.848,64.308,64.306,64.308h15.256v24.479h95.877v-24.479h24.058c30.605,0,55.504-24.899,55.504-55.504C255,117.972,235.214,94.929,209.052,90.358z M160.439,210.008H94.562v-69.071h65.877V210.008z M82.255,107.712l-12.488,8.311c-1.945-2.924-5.177-4.67-8.643-4.67c-3.467,0-6.699,1.746-8.645,4.67l-12.488-8.311c4.734-7.113,12.634-11.359,21.133-11.359C69.622,96.353,77.521,100.599,82.255,107.712z M148.633,159.617h-42.266v-12h42.266V159.617z M148.633,180.489h-42.266v-12h42.266V180.489z M148.633,201.36h-42.266v-12h42.266V201.36z"></path></svg><span>Hashcod Cloud</span>';
  cloud.addEventListener('click',function(){win.dispatchEvent(new CustomEvent('hashcod:cloud-open'));});
  root.appendChild(top);root.appendChild(pad);root.appendChild(caption);root.appendChild(cloud);
  cell=doc.createElement('div');cell.className='hkm-cell';cell.hidden=true;cell.setAttribute('aria-hidden','true');
  cursor=doc.createElement('div');cursor.className='hkm-cursor';cursor.hidden=true;cursor.setAttribute('aria-hidden','true');cursor.appendChild(makeCursor());
  doc.body.appendChild(root);doc.body.appendChild(cell);doc.body.appendChild(cursor);
  var g=grid();col=Math.floor(g.cols/2);row=Math.floor(g.rows/2);
}
/* El teclado vive en el espacio de la derecha, justo debajo de la mascota (el panda), centrado con ella: aparece cuando ella aparece. */
function watchMascot(){
  var obs=null,dock=null,measured=false;
  /* Se alinea con el lugar de reposo de la mascota (su tamaño real en cada pantalla): mismo ancho y misma distancia al borde derecho, así queda centrado debajo de ella. */
  function measure(force){
    if(!dock)return;
    var walking=dock.classList.contains('is-walking')||/[1-9]/.test((dock.style.getPropertyValue('--wx')||'0').replace(/\.0+px/,''));
    if(walking&&measured&&!force)return;
    var r=dock.getBoundingClientRect(),vw=doc.documentElement.clientWidth||win.innerWidth;
    if(!r.width||walking)return;
    measured=true;
    var w=Math.max(Math.round(r.width),96);                           /* nunca más pequeño de lo que se pueda pulsar */
    root.style.setProperty('--hkm-size',w+'px');
    root.style.setProperty('--hkm-y',Math.round(r.bottom+28)+'px');   /* debajo de la mascota, con aire: no pegado */
    root.style.setProperty('--hkm-right',Math.max(6,Math.round(vw-r.right+r.width/2-w/2))+'px');
  }
  function sync(){
    var on=!!(dock&&dock.classList.contains('is-ready')&&dock.classList.contains('is-page-visible'));
    if(on)measure(false);
    root.hidden=!on;
  }
  function attach(){
    var d=doc.getElementById('hashcodPageMascotDock');
    if(!d||d===dock)return!!d;
    dock=d;if(obs)obs.disconnect();
    obs=new MutationObserver(sync);obs.observe(dock,{attributes:true,attributeFilter:['class']});sync();return true;
  }
  win.addEventListener('resize',function(){measured=false;sync();});
  if(!attach()){var wait=new MutationObserver(function(){if(attach())wait.disconnect();});wait.observe(doc.body,{childList:true,subtree:true});}
}
function init(){
  if(!doc.body){doc.addEventListener('DOMContentLoaded',init,{once:true});return;}
  build();watchMascot();
  win.addEventListener('keydown',onKey,true);
  win.addEventListener('resize',function(){if(active){clamp();place();}});
}
win.HashcodKeyMouse=Object.freeze({
  toggle:function(){setActive(!active);},
  status:function(){var p=point();return{active:active,col:col,row:row,x:p.x,y:p.y,auto:auto>=0?NAMES[auto]:null,block:BLOCK};}
});
init();
})();
