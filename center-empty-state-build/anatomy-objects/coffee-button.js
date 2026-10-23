import { buildPressObject } from './press-template.js';

export const META = { slug: 'coffee-button', title: 'Cafetera', hint: 'Presiona el botón para servir café.', mode: 'press' };

export function build() {
  const base = { x: -40, y: -26, w: 80, d: 52, r: 10 };
  const lid = { x: 16, y: -8, w: 14, d: 10, r: 4 };

  const result = buildPressObject({
    label: 'Cafetera',
    base, baseHeight: 60,
    lid, lidHeight: 6, lidRestZ: 60, lidPressZ: 55,
    azimuth: 40,
    extraParts: (P, k) => [
      k.solidSvg(k.slabOf({ x: -28, y: -14, w: 18, d: 20, r: 2 }, 0, 20, P, 4), { tone: 'mid' }),
    ],
    accessory: {
      svg: (P, k) => k.solidSvg(k.slabOf({ x: -27, y: -13, w: 16, d: 18, r: 1 }, 1, 18, P, 3), { tone: 'hi' }),
      apply: (el, value) => { el.style.transformBox = 'fill-box'; el.style.transformOrigin = 'bottom'; el.style.transform = `scaleY(${Math.max(0.02, value).toFixed(2)})`; },
    },
  });

  return { ...result, readout: value => (value >= 1 ? 'Taza llena' : value > 0 ? 'Sirviendo…' : 'Lista') };
}
