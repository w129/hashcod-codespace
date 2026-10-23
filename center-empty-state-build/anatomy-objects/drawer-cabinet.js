import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'drawer-cabinet', title: 'Cajonera', hint: 'Desliza para abrir el cajón.', mode: 'slide' };

export function build() {
  const base = { x: -40, y: -26, w: 80, d: 52, r: 4 };
  const carriage = { x: -34, y: -20, w: 68, d: 40, r: 2 };

  const result = buildSlideObject({
    label: 'Cajonera',
    base, baseHeight: 60,
    carriage, carriageHeight: 30, carriageZ: 15, travel: 46,
    azimuth: 40,
  });

  return { ...result, readout: value => (value > 0.85 ? 'Cajón abierto' : value > 0 ? 'Abriendo…' : 'Cerrado') };
}
