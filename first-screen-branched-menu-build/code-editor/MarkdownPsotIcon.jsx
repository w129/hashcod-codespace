import React from 'react';
// «Constancia PSOT»: insignia Markdown (M↓) y el icono de Formularios PSOT de la plataforma (center-empty-state-build/FormsIcon.jsx)
// simplificado para 15 px: documento con esquina doblada y sello (punto), y el timbre de goma montado sobre su esquina inferior derecha.
// Las líneas de texto y el doble anillo del original (trazos de 12/512) se quitan: a esta escala miden menos de medio píxel.
// Insignia: marca oficial de Markdown (Dustin Curtis, CC0) con una muesca que sigue el contorno izquierdo del documento a 25 de
// distancia (arcos concéntricos R67/R42), como en los iconos ZIP y carpeta. Dibujo: keyline H-Rect; radios con una sola escala
// (skill corner-radius-control): exterior 42, pared 26, interior 16; el timbre separado del documento por un hueco uniforme de 18.
// Relleno evenodd y color heredado, como los iconos vecinos de la barra.
export default function MarkdownPsotIcon({ width = 29, height = 15 }) {
  return <svg width={width} height={height} viewBox="660 188 744 316" fill="currentColor" aria-hidden="true" focusable="false"><path fillRule="evenodd" d="M706 194.5H1224C1232.8 194.5 1240 201.7 1240 210.5V215.2C1240 224 1232.8 231.2 1224 231.2C1187 231.2 1157 261.2 1157 298.2V394.2C1157 431.2 1187 461.2 1224 461.2C1232.8 461.2 1240 468.4 1240 477.2V481.9C1240 490.7 1232.8 497.9 1224 497.9H706C682.8 497.9 664 479.1 664 455.9V236.5C664 213.3 682.8 194.5 706 194.5ZM735.1 426.8L735.1 265.6L782.5 265.6L829.9 324.9L877.3 265.6L924.7 265.6L924.7 426.8L877.3 426.8L877.3 334.3L829.9 393.6L782.5 334.3L782.5 426.8ZM1031.3 426.8L960.2 348.6L1007.7 348.6L1007.7 265.6L1055 265.6L1055 348.6L1102.5 348.6ZM1224 256.2H1270L1300 286.2V370H1278A34 34 0 0 0 1274 370.2V297H1259.2V282.2H1224C1215.2 282.2 1208 289.4 1208 298.2V394.2C1208 403 1215.2 410.2 1224 410.2H1244V436.2H1224C1200.8 436.2 1182 417.4 1182 394.2V298.2C1182 275 1200.8 256.2 1224 256.2ZM1226 330A15 15 0 1 0 1256 330A15 15 0 1 0 1226 330ZM1278 388H1330V351.9A26 26 0 1 1 1358 351.9V388H1384C1392.8 388 1400 395.2 1400 404V420.2C1400 429 1392.8 436.2 1384 436.2H1278C1269.2 436.2 1262 429 1262 420.2V404C1262 395.2 1269.2 388 1278 388Z" /></svg>;
}
