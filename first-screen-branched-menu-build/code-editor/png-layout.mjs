// Limit the canvas to conservative browser dimensions; never silently crop a document.
export const PNG_MAX_SIDE=16384;
export const PNG_MAX_PIXELS=16000000;
export function pngCapturePlan(width,height){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<0)throw Error('Dimensiones de imagen inválidas.');
 width=Math.ceil(width);height=Math.max(1,Math.ceil(height));
 const scale=Math.min(2,PNG_MAX_SIDE/width,PNG_MAX_SIDE/height,Math.sqrt(PNG_MAX_PIXELS/(width*height)));
 if(scale<1)throw Error('El documento es demasiado largo para una sola imagen PNG. Divídelo o utiliza PDF.');
 return {width,height,scale,pixelWidth:Math.floor(width*scale),pixelHeight:Math.floor(height*scale)};
}
export function pngFileName(name){return (String(name||'documento').split(/[\\/]/).pop().replace(/\.(md|markdown)$/i,'')||'documento')+'.png';}
