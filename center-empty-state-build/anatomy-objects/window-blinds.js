import { buildSlideObject } from './slide-template.js';

export const META = { slug: 'window-blinds', title: 'Persiana', hint: 'Desliza el cordón para subir la persiana.', mode: 'slide' };

export function build() {
  const base = { x: -40, y: -2, w: 80, d: 4, r: 1 };
  const carriage = { x: -34, y: 0, w: 4, d: 2, r: 0 };

  const result = buildSlideObject({
    label: 'Persiana',
    base, baseHeight: 2,
    carriage, carriageHeight: 2, carriageZ: 2, travel: 58,
    azimuth: 40,
    extraParts: (P, k) => {
      const slats = [];
      for (let i = 0; i < 9; i++) slats.push(`<g class="am-blind-slat" data-i="${i}">${k.solidSvg(k.slabOf({ x: -38, y: -1.5, w: 76, d: 3, r: 0 }, -6 - i * 7, 4, P, 2), { tone: i % 2 ? 'mid' : 'lo' })}</g>`);
      return slats;
    },
  });

  return {
    svg: result.svg,
    applyState(root, value) {
      result.applyState(root, value);
      root.querySelectorAll('.am-blind-slat').forEach(el => {
        const i = Number(el.dataset.i);
        el.style.transform = `translateY(${(-value * (14 + i * 2)).toFixed(1)}px)`;
        el.style.opacity = Math.max(0.1, 1 - value).toFixed(2);
      });
    },
    readout: value => (value > 0.85 ? 'Persiana subida' : value > 0 ? 'Subiendo…' : 'Bajada'),
  };
}
