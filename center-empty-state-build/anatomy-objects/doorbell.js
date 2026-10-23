import { buildPressObject } from './press-template.js';

export const META = { slug: 'doorbell', title: 'Timbre', hint: 'Presiona el botón para tocar.', mode: 'press' };

export function build() {
  const base = { x: -34, y: -50, w: 68, d: 100, r: 14 };
  const lid = { x: -16, y: -16, w: 32, d: 32, r: 16 };

  const result = buildPressObject({
    label: 'Timbre',
    base, baseHeight: 10,
    lid, lidHeight: 10, lidRestZ: 10, lidPressZ: 4,
    accessory: {
      svg: (P, k) => k.lineSvg(k.ring(0, 0, 18, 11, P, 40), { tone: 'mid' }),
      apply: (el, value) => {
        const ring = Math.max(0, value);
        el.style.opacity = (1 - ring).toFixed(2);
        el.style.transform = `scale(${(1 + ring * 1.6).toFixed(2)})`;
        el.style.transformOrigin = 'center';
      },
    },
  });

  return { ...result, readout: value => (value > 0.9 ? 'Din-don' : value > 0 ? 'Sonando…' : 'En espera') };
}
