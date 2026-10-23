import { buildPressObject } from './press-template.js';

export const META = { slug: 'keyboard-key', title: 'Tecla mecánica', hint: 'Presiona para activar el interruptor.', mode: 'press' };

export function build() {
  const base = { x: -26, y: -26, w: 52, d: 52, r: 6 };
  const lid = { x: -20, y: -20, w: 40, d: 40, r: 5 };

  const result = buildPressObject({
    label: 'Tecla mecánica',
    base, baseHeight: 16,
    lid, lidHeight: 14, lidRestZ: 24, lidPressZ: 17,
    azimuth: 40,
    accessory: {
      svg: (P, k) => k.solidSvg(k.slabOf({ x: -14, y: -14, w: 28, d: 28, r: 3 }, 16, 1.5, P, 8), { tone: 'hi', lit: true }),
      apply: (el, value) => { el.style.opacity = (value > 0.6 ? 1 : 0).toFixed(0); },
    },
  });

  return { ...result, readout: value => (value > 0.6 ? 'Tecla activada' : value > 0 ? 'Viajando…' : 'Liberada') };
}
