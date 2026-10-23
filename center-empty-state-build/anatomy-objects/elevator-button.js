import { buildPressObject } from './press-template.js';

export const META = { slug: 'elevator-button', title: 'Botón de ascensor', hint: 'Presiona para llamar al ascensor.', mode: 'press' };

export function build() {
  const base = { x: -24, y: -8, w: 48, d: 16, r: 4 };
  const lid = { x: -10, y: 2, w: 20, d: 4, r: 10 };

  const result = buildPressObject({
    label: 'Botón de ascensor',
    base, baseHeight: 60,
    lid, lidHeight: 8, lidRestZ: 68, lidPressZ: 62,
    azimuth: 38,
    accessory: {
      svg: (P, k) => k.solidSvg(k.cylinder(0, 4, 9, 62, 1.5, P, 28), { tone: 'hi', lit: true }),
      apply: (el, value) => { el.style.opacity = Math.max(0.12, value).toFixed(2); },
    },
  });

  return { ...result, readout: value => (value > 0.9 ? 'Llamando' : value > 0 ? 'Presionando…' : 'Apagado') };
}
