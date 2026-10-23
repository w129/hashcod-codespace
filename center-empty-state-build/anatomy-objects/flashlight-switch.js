import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'flashlight-switch', title: 'Linterna', hint: 'Desliza el interruptor para encenderla.', mode: 'slide' };

export function build() {
  const base = { x: -60, y: -14, w: 120, d: 28, r: 14 };
  const carriage = { x: -8, y: -6, w: 16, d: 12, r: 4 };

  const result = buildSlideObject({
    label: 'Linterna',
    base, baseHeight: 24,
    carriage, carriageHeight: 6, carriageZ: 24, travel: 30,
    azimuth: 40,
    extraParts: (P, k) => [k.solidSvg(k.cylinder(-50, 0, 16, 24, 10, P, 28), { tone: 'mid' })],
    readout: {
      svg: (P, k) => {
        const tip = k.iso([-66, 0, 29], P), a = k.iso([-10, -24, 29], P), b = k.iso([-10, 24, 29], P);
        return `<path class="iso-fill" d="M${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}Z" fill="var(--anatomy-hi)"/>`;
      },
      apply: (el, value) => { el.style.opacity = (value > 0.5 ? (value - 0.5) * 1.6 : 0).toFixed(2); },
    },
  });

  return { ...result, readout: value => (value > 0.5 ? 'Encendida' : 'Apagada') };
}
