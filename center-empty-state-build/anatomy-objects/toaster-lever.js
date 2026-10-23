import { buildPressObject } from './press-template.js';

export const META = { slug: 'toaster-lever', title: 'Tostadora', hint: 'Baja la palanca para tostar.', mode: 'press' };

export function build() {
  const base = { x: -40, y: -28, w: 80, d: 56, r: 14 };
  const lid = { x: 30, y: -16, w: 8, d: 10, r: 2 };

  const result = buildPressObject({
    label: 'Tostadora',
    base, baseHeight: 54,
    lid, lidHeight: 30, lidRestZ: 30, lidPressZ: 6,
    azimuth: 40,
    extraParts: (P, k) => [
      k.solidSvg(k.slabOf({ x: -24, y: -12, w: 18, d: 24, r: 2 }, 38, 16, P, 4), { tone: 'mid' }),
      k.solidSvg(k.slabOf({ x: 2, y: -12, w: 18, d: 24, r: 2 }, 38, 16, P, 4), { tone: 'mid' }),
    ],
  });

  return { ...result, readout: value => (value > 0.9 ? 'Tostando…' : value > 0 ? 'Bajando palanca…' : 'Lista') };
}
