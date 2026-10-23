import { buildPressObject } from './press-template.js';

export const META = { slug: 'camera-shutter', title: 'Cámara', hint: 'Presiona el disparador para fotografiar.', mode: 'press' };

export function build() {
  const base = { x: -48, y: -30, w: 96, d: 60, r: 8 };
  const lid = { x: 20, y: -22, w: 16, d: 10, r: 4 };

  const result = buildPressObject({
    label: 'Cámara',
    base, baseHeight: 26,
    lid, lidHeight: 8, lidRestZ: 26, lidPressZ: 20,
    extraParts: (P, k) => [
      k.solidSvg(k.cylinder(-6, 0, 20, 26, 14, P, 36), { tone: 'mid' }),
      k.solidSvg(k.cylinder(-6, 0, 14, 40, 3, P, 30), { tone: 'lo' }),
    ],
    accessory: {
      svg: (P, k) => `<circle cx="${k.iso([-6, 0, 40], P)[0].toFixed(1)}" cy="${k.iso([-6, 0, 40], P)[1].toFixed(1)}" r="26" fill="white"/>`,
      apply: (el, value) => { const flash = Math.max(0, (value - 0.85) / 0.15); el.style.opacity = flash.toFixed(2); },
    },
  });

  return { ...result, readout: value => (value > 0.9 ? '¡Clic!' : value > 0 ? 'Enfocando…' : 'Listo') };
}
