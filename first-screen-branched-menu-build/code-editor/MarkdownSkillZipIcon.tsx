import React from 'react';
// «Exportar como skill (ZIP)»: insignia Markdown (M↓) y un archivo ZIP (esquina doblada y cremallera con su tirador).
// Insignia redibujada limpia con la geometría de la marca oficial de Markdown (Dustin Curtis, CC0): rectángulo 208×128 con radio
// exterior 42 (2 px a 15 px de alto) en Bézier cúbicas, y la M y la flecha como huecos. Borde derecho recto y paralelo al del
// archivo, con un hueco igual a la pared (25–26); los dos centrados en altura. Archivo: keyline V-Rect, radios con una sola escala
// (skill corner-radius-control): exterior 42, pared 26, interior 16 concéntrico; el tirador 10 y su ventana 0. Relleno evenodd y
// color heredado, como los iconos vecinos de la barra.
export default function MarkdownSkillZipIcon({ width = 29, height = 15 }) {
  return <svg width={width} height={height} viewBox="660 188 744 316" fill="currentColor" aria-hidden="true" focusable="false"><path fillRule="evenodd" d="M706 194.5H1115C1138.2 194.5 1157 213.3 1157 236.5V455.9C1157 479.1 1138.2 497.9 1115 497.9H706C682.8 497.9 664 479.1 664 455.9V236.5C664 213.3 682.8 194.5 706 194.5ZM735.1 426.8L735.1 265.6L782.5 265.6L829.9 324.9L877.3 265.6L924.7 265.6L924.7 426.8L877.3 426.8L877.3 334.3L829.9 393.6L782.5 334.3L782.5 426.8ZM1031.3 426.8L960.2 348.6L1007.7 348.6L1007.7 265.6L1055 265.6L1055 348.6L1102.5 348.6ZM1224 219.2H1318L1388 289.2V431.2C1388 454.4 1369.2 473.2 1346 473.2H1224C1200.8 473.2 1182 454.4 1182 431.2V261.2C1182 238 1200.8 219.2 1224 219.2ZM1224 245.2H1307.2L1362 300V431.2C1362 440 1354.8 447.2 1346 447.2H1224C1215.2 447.2 1208 440 1208 431.2V261.2C1208 252.4 1215.2 245.2 1224 245.2ZM1307.2 245.2V300H1362ZM1260 245.2H1286V269.2H1260ZM1234 269.2H1260V293.2H1234ZM1260 293.2H1286V317.2H1260ZM1234 317.2H1260V341.2H1234ZM1242 349.2H1278C1283.5 349.2 1288 353.7 1288 359.2V413.2C1288 418.7 1283.5 423.2 1278 423.2H1242C1236.5 423.2 1232 418.7 1232 413.2V359.2C1232 353.7 1236.5 349.2 1242 349.2ZM1248 379.2H1272V407.2H1248Z" /></svg>;
}
