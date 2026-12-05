import { FACES } from '../first-screen-branched-menu-build/lib/notionists-faces.js';

// Las caras Notionists como SVG en línea, listas para páginas con CSP estricto (style-src 'self'): sus dos style="" pasan a clases
// (.hnf-lum / .hnf-blend, definidas en intake-window.css e intake-admin.css) y su <mask id="viewboxMask"> lleva un id propio para
// que dos caras en la misma pantalla no choquen (también la máscara del cuerpo, bodyVariantNN-a). Ocho caras: las dos del teclado
// «Tu límite» y seis más armadas con el mismo arte CC0 (first-screen-branched-menu-build/lib/notionists-faces.js).
export const FACE_NAMES = { original: 'Original', mujer: 'Mujer', rizos: 'Rizos', gafas: 'Gafas', barba: 'Barba', coleta: 'Coleta', canas: 'Canas', gorra: 'Gorra' };
export function faceSvg(name, id) {
  const tag = String(id).replace(/[^\w-]/g, '');
  return (FACES[name] || FACES.original)
    .replaceAll('viewboxMask', `hnf-${tag}`)
    .replace(/bodyVariant(\w+)-a/g, `hnf-${tag}-body$1`)
    .replaceAll('style="mask-type:luminance"', 'class="hnf-lum"')
    .replaceAll('style="mix-blend-mode:difference"', 'class="hnf-blend"')
    .replace(/width="96" height="96"/, 'width="100%" height="100%"');
}
