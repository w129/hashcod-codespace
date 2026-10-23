import { buildPressObject } from './press-template.js';

export const META = { slug: 'stapler', title: 'Engrapadora', hint: 'Presiona para engrapar.', mode: 'press' };

export function build() {
  const base = { x: -70, y: -20, w: 140, d: 42, r: 8 };
  const lid = { x: -64, y: -16, w: 118, d: 32, r: 10 };
  const hinge = { x: 52, y: -14, w: 14, d: 28, r: 3 };

  const result = buildPressObject({
    label: 'Engrapadora',
    base, baseHeight: 8,
    lid, lidHeight: 16, lidRestZ: 22, lidPressZ: 9,
    extraParts: (P, k) => [k.solidSvg(k.slabOf(hinge, 8, 22 + 16 - 8, P, 6, 0.6), { tone: 'mid' })],
    accessory: {
      svg: (P, k) => {
        const a = { x: -10, y: 22, w: 3, d: 8, r: 0 };
        const b = { x: 7, y: 22, w: 3, d: 8, r: 0 };
        return k.solidSvg(k.slabOf(a, 0, 3, P, 4), { tone: 'mid' }) + k.solidSvg(k.slabOf(b, 0, 3, P, 4), { tone: 'mid' });
      },
      apply: (el, value) => {
        const show = Math.max(0, (value - 0.75) / 0.25);
        el.style.opacity = show.toFixed(2);
        el.style.transform = `translateY(${((1 - show) * 6).toFixed(1)}px)`;
      },
    },
  });

  return { ...result, readout: value => (value > 0.95 ? 'Grapa expulsada' : value > 0 ? 'Presionando…' : 'En reposo') };
}
