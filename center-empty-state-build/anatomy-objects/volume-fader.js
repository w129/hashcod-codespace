import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'volume-fader', title: 'Mezcladora de audio', hint: 'Desliza el fader para subir el volumen.', mode: 'slide' };

export function build() {
  const base = { x: -50, y: -26, w: 100, d: 52, r: 10 };
  const carriage = { x: -44, y: -6, w: 10, d: 12, r: 4 };

  const leds = [-30, -16, -2, 12, 26].map((x, i) => ({ x, threshold: (i + 1) / 6 }));

  const result = buildSlideObject({
    label: 'Mezcladora de audio',
    base, baseHeight: 18,
    carriage, carriageHeight: 6, carriageZ: 18, travel: 74,
    azimuth: 40,
    readout: {
      svg: (P, k) => leds.map(led => `<g data-x="${led.x}" data-threshold="${led.threshold}">${k.solidSvg(k.slabOf({ x: led.x - 3, y: 10, w: 6, d: 6, r: 1 }, 18, 6, P, 4), { tone: 'hi', lit: true })}</g>`).join(''),
      apply: (el, value) => {
        el.querySelectorAll('g[data-threshold]').forEach(g => { g.style.opacity = value >= Number(g.dataset.threshold) ? '1' : '.12'; });
      },
    },
  });

  return { ...result, readout: value => `Volumen ${Math.round(value * 100)}` };
}
