// Shared builder for the 11 "press" objects: a base, a lid/arm/plunger that travels straight down when
// pressed, and an optional small accessory that reveals near full press (an ejected staple, a filling cup...).
// Real isometric geometry from anatomy-kit/iso-kit.mjs; only the dimensions/colors/accessory differ per object
// (see the object files in this folder) -- the moving-part technique itself (screen-space translate driven by
// a spring value) is the one real technique, reused honestly rather than faked 11 separate times.
import * as k from '../anatomy-kit/iso-kit.mjs';

export function buildPressObject({
  width = 560, height = 380, label,
  base, baseHeight, lid, lidHeight, lidRestZ, lidPressZ,
  extraParts = () => [], accessory = null, azimuth = 42,
}) {
  const bbox = [
    ...k.boxCorners(base, 0, baseHeight),
    ...k.boxCorners(lid, lidRestZ, lidRestZ + lidHeight),
  ];
  const P = k.fitProjection(bbox, width, height, { pad: 40, azimuth });

  const parts = [];
  parts.push(k.solidSvg(k.slabOf(base, 0, baseHeight, P, 10, 1.4), { tone: 'lo', halo: true }));
  parts.push(...extraParts(P, k));
  parts.push(`<g class="am-moving" data-part="lid">${k.solidSvg(k.slabOf(lid, lidRestZ, lidHeight, P, 10, 1.2), { tone: 'hi' })}</g>`);
  if (accessory) parts.push(`<g class="am-accessory" data-part="accessory">${accessory.svg(P, k)}</g>`);

  const svg = k.figureSvg({ width, height, label, body: parts.join(''), standalone: false, className: 'anatomy-object' });

  const restPoint = k.iso([lid.x + lid.w / 2, lid.y + lid.d / 2, lidRestZ], P);
  const pressPoint = k.iso([lid.x + lid.w / 2, lid.y + lid.d / 2, lidPressZ], P);
  const dx = pressPoint[0] - restPoint[0], dy = pressPoint[1] - restPoint[1];

  return {
    svg,
    applyState(root, value) {
      const moving = root.querySelector('[data-part="lid"]');
      if (moving) moving.style.transform = `translate(${(dx * value).toFixed(2)}px, ${(dy * value).toFixed(2)}px)`;
      const acc = root.querySelector('[data-part="accessory"]');
      if (acc && accessory) accessory.apply(acc, value);
    },
  };
}
