import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'zipper-pull', title: 'Cierre de cremallera', hint: 'Desliza el cursor para abrir el cierre.', mode: 'slide' };

export function build() {
  const base = { x: -54, y: -6, w: 108, d: 12, r: 2 };
  const carriage = { x: -50, y: -4, w: 10, d: 8, r: 2 };

  const result = buildSlideObject({
    label: 'Cierre de cremallera',
    base, baseHeight: 2,
    carriage, carriageHeight: 6, carriageZ: 2, travel: 92,
    azimuth: 40,
  });

  return { ...result, readout: value => (value > 0.85 ? 'Abierto' : value > 0 ? 'Abriendo…' : 'Cerrado') };
}
