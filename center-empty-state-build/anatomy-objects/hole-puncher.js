import { buildPressObject } from './press-template.js';

export const META = { slug: 'hole-puncher', title: 'Perforadora', hint: 'Presiona la palanca para perforar.', mode: 'press' };

export function build() {
  const base = { x: -56, y: -34, w: 112, d: 68, r: 10 };
  const lid = { x: -50, y: -10, w: 34, d: 50, r: 8 };

  const result = buildPressObject({
    label: 'Perforadora',
    base, baseHeight: 10,
    lid, lidHeight: 54, lidRestZ: 10, lidPressZ: 3,
    extraParts: (P, k) => [
      k.solidSvg(k.cylinder(-30, 10, 3, 10, 4, P, 24), { tone: 'mid' }),
      k.solidSvg(k.cylinder(0, 10, 3, 10, 4, P, 24), { tone: 'mid' }),
      k.solidSvg(k.cylinder(28, 10, 3, 10, 4, P, 24), { tone: 'mid' }),
    ],
  });

  return { ...result, readout: value => (value > 0.9 ? 'Perforado' : value > 0 ? 'Presionando…' : 'Listo') };
}
