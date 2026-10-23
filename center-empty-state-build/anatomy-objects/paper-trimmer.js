import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'paper-trimmer', title: 'Guillotina de papel', hint: 'Desliza la cuchilla para cortar.', mode: 'slide' };

export function build() {
  const base = { x: -50, y: -34, w: 100, d: 68, r: 8 };
  const carriage = { x: -52, y: -36, w: 6, d: 72, r: 2 };

  const result = buildSlideObject({
    label: 'Guillotina de papel',
    base, baseHeight: 4,
    carriage, carriageHeight: 10, carriageZ: 4, travel: 96,
    azimuth: 40,
    extraParts: (P, k) => [k.solidSvg(k.slabOf({ x: -44, y: -26, w: 88, d: 52, r: 1 }, 4, 1, P, 4), { tone: 'hi' })],
  });

  return { ...result, readout: value => (value > 0.85 ? 'Corte terminado' : value > 0 ? 'Cortando…' : 'Lista') };
}
