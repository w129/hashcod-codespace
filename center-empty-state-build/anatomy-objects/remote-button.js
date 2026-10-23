import { buildPressObject } from './press-template.js';

export const META = { slug: 'remote-button', title: 'Control remoto', hint: 'Presiona el botón para emitir una señal.', mode: 'press' };

export function build() {
  const base = { x: -20, y: -62, w: 40, d: 124, r: 14 };
  const lid = { x: -10, y: -42, w: 20, d: 16, r: 6 };

  const result = buildPressObject({
    label: 'Control remoto',
    base, baseHeight: 14,
    lid, lidHeight: 6, lidRestZ: 14, lidPressZ: 10,
    extraParts: (P, k) => [
      k.solidSvg(k.cylinder(0, 50, 3, 14, 2, P, 20), { tone: 'mid' }),
    ],
    accessory: {
      svg: (P, k) => k.solidSvg(k.cylinder(0, 50, 2.2, 16, 1.4, P, 16), { tone: 'hi', lit: true }),
      apply: (el, value) => { el.style.opacity = value.toFixed(2); },
    },
  });

  return { ...result, readout: value => (value > 0.9 ? 'Señal enviada' : value > 0 ? 'Transmitiendo…' : 'En espera') };
}
