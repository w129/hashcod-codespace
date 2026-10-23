import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'sliding-door', title: 'Puerta corrediza', hint: 'Desliza para abrir la puerta.', mode: 'slide' };

export function build() {
  const base = { x: -50, y: -4, w: 100, d: 8, r: 2 };
  const carriage = { x: -46, y: -2, w: 46, d: 4, r: 1 };

  const result = buildSlideObject({
    label: 'Puerta corrediza',
    base, baseHeight: 4,
    carriage, carriageHeight: 70, carriageZ: 4, travel: 48,
    azimuth: 40,
    extraParts: (P, k) => [
      k.solidSvg(k.slabOf({ x: -50, y: -2, w: 100, d: 4, r: 1 }, 74, 3, P, 2), { tone: 'mid' }),
    ],
  });

  return { ...result, readout: value => (value > 0.85 ? 'Abierta' : value > 0 ? 'Deslizando…' : 'Cerrada') };
}
