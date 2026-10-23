// Shared builder for the 9 "slide" objects: a base/rail and a carriage that travels along one horizontal axis
// as the pointer moves across the figure, plus an optional readout element driven by the same value (a glow,
// a fill level, a row of lights). Same real-geometry/real-projection approach as press-template.js.
import * as k from '../anatomy-kit/iso-kit.mjs';

export function buildSlideObject({
  width = 560, height = 380, label,
  base, baseHeight, carriage, carriageHeight, carriageZ, travel,
  extraParts = () => [], readout = null, azimuth = 42,
}) {
  const bbox = [
    ...k.boxCorners(base, 0, baseHeight),
    ...k.boxCorners({ ...carriage, x: carriage.x - travel / 2, w: carriage.w + travel }, carriageZ, carriageZ + carriageHeight),
  ];
  const P = k.fitProjection(bbox, width, height, { pad: 40, azimuth });

  const parts = [];
  parts.push(k.solidSvg(k.slabOf(base, 0, baseHeight, P, 10, 1.4), { tone: 'lo', halo: true }));
  parts.push(...extraParts(P, k));
  parts.push(`<g class="am-moving" data-part="carriage">${k.solidSvg(k.slabOf(carriage, carriageZ, carriageHeight, P, 8, 1), { tone: 'hi' })}</g>`);
  if (readout) parts.push(`<g data-part="readout">${readout.svg(P, k)}</g>`);

  const svg = k.figureSvg({ width, height, label, body: parts.join(''), standalone: false, className: 'anatomy-object' });

  const from = k.iso([carriage.x, carriage.y, carriageZ], P);
  const to = k.iso([carriage.x + travel, carriage.y, carriageZ], P);
  const dx = to[0] - from[0], dy = to[1] - from[1];

  return {
    svg,
    applyState(root, value) {
      const moving = root.querySelector('[data-part="carriage"]');
      if (moving) moving.style.transform = `translate(${(dx * value).toFixed(2)}px, ${(dy * value).toFixed(2)}px)`;
      const r = root.querySelector('[data-part="readout"]');
      if (r && readout) readout.apply(r, value);
    },
  };
}
