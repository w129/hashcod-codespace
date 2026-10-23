import { buildPressObject } from './press-template.js';

export const META = { slug: 'push-pin-dispenser', title: 'Dispensador de chinchetas', hint: 'Presiona para liberar una chincheta.', mode: 'press' };

export function build() {
  const base = { x: -22, y: -22, w: 44, d: 44, r: 10 };
  const lid = { x: -16, y: -16, w: 32, d: 32, r: 8 };

  const result = buildPressObject({
    label: 'Dispensador de chinchetas',
    base, baseHeight: 40,
    lid, lidHeight: 8, lidRestZ: 40, lidPressZ: 34,
    azimuth: 40,
    accessory: {
      svg: (P, k) => k.solidSvg(k.cylinder(0, 0, 3, -4, 2, P, 16), { tone: 'mid' }) + k.solidSvg(k.cylinder(0, 0, 0.6, -14, 10, P, 10), { tone: 'lo' }),
      apply: (el, value) => {
        const drop = Math.max(0, (value - 0.7) / 0.3);
        el.style.opacity = drop.toFixed(2);
        el.style.transform = `translateY(${(-drop * 14).toFixed(1)}px)`;
      },
    },
  });

  return { ...result, readout: value => (value > 0.95 ? 'Chincheta liberada' : value > 0 ? 'Presionando…' : 'Cargado') };
}
