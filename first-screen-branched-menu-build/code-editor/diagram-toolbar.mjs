// SVG controls are created after sanitization; no user markup is executed.
const NS='http://www.w3.org/2000/svg';
const icons=[
 ['step','Rectángulo','M4 5h16v14H4z'],
 ['start','Inicio o final','M8 5h8a7 7 0 0 1 0 14H8A7 7 0 0 1 8 5z'],
 ['circle','Elipse','M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z'],
 ['decision','Decisión','M12 3l9 9-9 9-9-9z'],
 ['database','Base de datos','M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0'],
 ['document','Documento','M5 3h9l5 5v13H5zM14 3v5h5'],
 ['note','Nota','M4 4h16v12l-4 4H4zM16 20v-4h4'],
 ['connect','Conectar figuras','M3 12h17m-5-5 5 5-5 5'],
 ['edit','Nombre y propiedades','M4 20h4L20 8l-4-4L4 16zM13 7l4 4'],
 ['color','Color de figura','M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h6c3 0 2-10-7-10zM7 10h.01M10 6h.01M15 6h.01'],
 ['layout','Organizar diagrama','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
 ['duplicate','Duplicar figura','M8 8h12v12H8zM4 16V4h12'],
 ['delete','Eliminar figura o conexión','M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7']
];
export function diagramToolbar(){
 const bar=document.createElement('div');bar.className='hce-diagram-toolbar';bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','Herramientas del diagrama');
 for(const [action,label,d] of icons){
  const b=document.createElement('button');b.setAttribute('type','button');b.setAttribute('title',label);b.setAttribute('aria-label',label);b.setAttribute('data-hfm-diagram-action',action);
  const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','16');svg.setAttribute('height','16');svg.setAttribute('aria-hidden','true');
  const p=document.createElementNS(NS,'path');for(const [k,v] of Object.entries({d,fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','stroke-linejoin':'round'}))p.setAttribute(k,v);svg.append(p);b.append(svg);bar.append(b);
 }
 return bar;
}
