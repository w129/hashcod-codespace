import { buildPressObject } from './press-template.js';

export const META = { slug: 'soap-dispenser', title: 'Dispensador de jabón', hint: 'Presiona la bomba para dosificar.', mode: 'press' };

export function build() {
  const base = { x: -18, y: -18, w: 36, d: 36, r: 10 };
  const lid = { x: -9, y: -9, w: 18, d: 18, r: 6 };

  const result = buildPressObject({
    label: 'Dispensador de jabón',
    base, baseHeight: 54,
    lid, lidHeight: 10, lidRestZ: 60, lidPressZ: 50,
    azimuth: 40,
    extraParts: (P, k) => [k.solidSvg(k.cylinder(0, -16, 2, 46, 22, P, 16), { tone: 'mid' })],
    accessory: {
      svg: (P, k) => k.solidSvg(k.cylinder(0, -16, 2.6, 36, 5, P, 16), { tone: 'hi' }),
      apply: (el, value) => {
        const drop = Math.max(0, (value - 0.8) / 0.2);
        el.style.opacity = drop.toFixed(2);
        el.style.transform = `translateY(${(drop * 10).toFixed(1)}px)`;
      },
    },
  });

  return { ...result, readout: value => (value > 0.9 ? 'Jabón dosificado' : value > 0 ? 'Bombeando…' : 'Listo') };
}
