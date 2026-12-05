import { FACES } from '../first-screen-branched-menu-build/lib/notionists-faces.js';

// Las caras Notionists como SVG en línea, listas para páginas con CSP estricto (style-src 'self'): sus dos style="" pasan a clases
// (.hnf-lum / .hnf-blend, definidas en intake-window.css e intake-admin.css) y su <mask id="viewboxMask"> lleva un id propio para
// que dos caras en la misma pantalla no choquen.
export const FACE_NAMES = { original: 'Original', mujer: 'Mujer' };
export function faceSvg(name, id) {
  return (FACES[name] || FACES.original)
    .replaceAll('viewboxMask', `hnf-${String(id).replace(/[^\w-]/g, '')}`)
    .replaceAll('style="mask-type:luminance"', 'class="hnf-lum"')
    .replaceAll('style="mix-blend-mode:difference"', 'class="hnf-blend"')
    .replace(/width="96" height="96"/, 'width="100%" height="100%"');
}
