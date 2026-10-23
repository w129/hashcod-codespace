import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'desk-lamp-dimmer', title: 'Lámpara de mesa', hint: 'Desliza para regular el brillo.', mode: 'slide' };

export function build() {
  const base = { x: -16, y: -40, w: 32, d: 80, r: 10 };
  const carriage = { x: -6, y: -34, w: 12, d: 10, r: 4 };

  const result = buildSlideObject({
    label: 'Lámpara de mesa',
    base, baseHeight: 6,
    carriage, carriageHeight: 4, carriageZ: 6, travel: 56,
    azimuth: 38,
    extraParts: (P, k) => [
      k.solidSvg(k.cylinder(0, -34, 2, 6, 60, P, 14), { tone: 'mid' }),
      k.solidSvg(k.cylinder(0, -34, 10, 66, 8, P, 24), { tone: 'hi' }),
    ],
    readout: {
      svg: (P, k) => k.solidSvg(k.cylinder(0, -34, 7, 64, 2, P, 20), { tone: 'hi', lit: true }),
      apply: (el, value) => { el.style.opacity = Math.max(0.08, value).toFixed(2); },
    },
  });

  return { ...result, readout: value => `Brillo ${Math.round(value * 100)}%` };
}
