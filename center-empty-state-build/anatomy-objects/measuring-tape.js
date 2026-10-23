import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'measuring-tape', title: 'Cinta métrica', hint: 'Desliza para extender la cinta.', mode: 'slide' };

export function build() {
  const base = { x: -28, y: -28, w: 56, d: 56, r: 12 };
  const carriage = { x: 22, y: -3, w: 10, d: 6, r: 2 };

  const result = buildSlideObject({
    label: 'Cinta métrica',
    base, baseHeight: 26,
    carriage, carriageHeight: 4, carriageZ: 26, travel: 70,
    azimuth: 40,
  });

  return { ...result, readout: value => `${Math.round(value * 100)} cm` };
}
