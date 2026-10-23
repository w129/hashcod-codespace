// Builds a real isometric SVG figure ("module rack": a baseplate with labeled upright blocks, optional
// knobs and pipe connections) from a bounded, validated scene description, using the real projection,
// shading and solid-drawing math copied from wheresryan22/anatomy's kit (see ./anatomy-kit/). This is the
// renderer behind the Anatomy tool's "Generador" tab: an LLM only chooses what goes in the scene (labels,
// colors, heights, which modules connect), never raw coordinates or markup, so the geometry is always valid
// isometric art built by this real math, never anything the model writes or that gets injected as HTML.
import * as k from './anatomy-kit/iso-kit.mjs';

const MODULE_W = 30;
const MODULE_D = 28;
const GAP = 14;
const BASE_PAD = 18;
const PLATE_H = 7;
const WIDTH = 820;
const HEIGHT = 480;

const PALETTE = {
  slate: { top: '#d8dadf', 0: '#8b8f98', 1: '#9da1a9', 2: '#aeb2b9', 3: '#c2c5cb' },
  blue: { top: '#cfe0ff', 0: '#5b7dc4', 1: '#6d8cd0', 2: '#86a2db', 3: '#a4bbe6' },
  green: { top: '#d3f0dd', 0: '#4f9e70', 1: '#64ab80', 2: '#7fba93', 3: '#a0ccaf' },
  amber: { top: '#ffe9c2', 0: '#c98f2d', 1: '#d49f44', 2: '#deb161', 3: '#e8c586' },
  red: { top: '#ffd9d3', 0: '#c0564a', 1: '#cb6a5f', 2: '#d68277', 3: '#e2a299' },
  violet: { top: '#e6dbff', 0: '#8468c4', 1: '#9179cd', 2: '#a390d8', 3: '#b9aae2' },
};

export function moduleTone(colorName) {
  return PALETTE[colorName] ? colorName : 'slate';
}

function moduleStyle(colorName) {
  const p = PALETTE[moduleTone(colorName)];
  return `--anatomy-top:${p.top};--anatomy-lit-top:${p.top};--anatomy-shade-0:${p[0]};--anatomy-shade-1:${p[1]};--anatomy-shade-2:${p[2]};--anatomy-shade-3:${p[3]};`;
}

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * scene = { title, hint, modules: [{ label, color, height, knob, readout }], connections: [{ from, to }] }
 * Already validated/bounded by the caller (server-checked shape; see anatomy-ai.php's response contract).
 * Returns { svg, layout } where layout[i] = { label, readout, cx, index } in isometric page coordinates,
 * used to position the hover/focus readout in the surrounding React component.
 */
export function buildRackFigure(scene) {
  const modules = scene.modules.slice(0, 8);
  const n = Math.max(1, modules.length);
  const totalW = n * MODULE_W + (n - 1) * GAP;
  const positions = modules.map((_, i) => -totalW / 2 + i * (MODULE_W + GAP));
  const heights = modules.map(m => Math.max(16, Math.min(90, Number(m.height) || 40)));

  const plate = { x: -totalW / 2 - BASE_PAD, y: -MODULE_D / 2 - BASE_PAD, w: totalW + BASE_PAD * 2, d: MODULE_D + BASE_PAD * 2, r: 7 };
  const bbox = [
    ...k.boxCorners(plate, -PLATE_H, 0),
    ...positions.map((x, i) => [x + MODULE_W, MODULE_D / 2, heights[i] + 14]),
  ];
  const P = k.fitProjection(bbox, WIDTH, HEIGHT, { pad: 42, headroom: 10, azimuth: 42 });

  const parts = [];
  parts.push(k.solidSvg(k.slabOf(plate, -PLATE_H, PLATE_H, P, 10, 1.4), { tone: 'lo' }));

  // Connections: simple wires between module tops, drawn before the modules so endpoints tuck under them.
  const connectionPoints = positions.map((x, i) => [x + MODULE_W / 2, 0, heights[i] + 3]);
  for (const edge of (scene.connections || []).slice(0, 10)) {
    const from = connectionPoints[edge.from];
    const to = connectionPoints[edge.to];
    if (!from || !to || edge.from === edge.to) continue;
    const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, Math.max(from[2], to[2]) + 14];
    parts.push(k.wireSvg(k.iso(from, P), k.iso(to, P), { via: [k.iso(mid, P)], tone: 'mid' }));
  }

  const layout = [];
  modules.forEach((m, i) => {
    const x = positions[i];
    const plan = { x, y: -MODULE_D / 2 + 3, w: MODULE_W, d: MODULE_D - 6, r: 3 };
    const h = heights[i];
    const body = [k.solidSvg(k.slabOf(plan, 0, h, P, 10, 1.2), { tone: 'hi' })];
    if (m.knob) body.push(k.solidSvg(k.cylinder(x + MODULE_W / 2, 0, 6, h, 5, P, 24, 0.6), { tone: 'hi' }));
    const labelAt = k.iso([x + MODULE_W / 2, MODULE_D / 2 + 4, h / 2], P);
    body.push(`<text class="anatomy-module-label" x="${labelAt[0].toFixed(1)}" y="${labelAt[1].toFixed(1)}" text-anchor="middle">${escapeXml(String(m.label || '').slice(0, 24))}</text>`);
    const center = k.iso([x + MODULE_W / 2, 0, h], P);
    parts.push(`<g class="anatomy-module" data-index="${i}" style="${moduleStyle(m.color)}">${body.join('')}</g>`);
    layout.push({ index: i, label: String(m.label || ''), readout: String(m.readout || ''), cx: center[0], cy: center[1] });
  });

  // standalone:false — no embedded <style> (the platform's CSP has no 'unsafe-inline' for style-src, so a
  // runtime-injected inline stylesheet is silently dropped). The real ISO_CSS rules are bundled for real into
  // anatomy-tool.css instead; the caller wraps this SVG in a `.iso` / data-theme="light" element for them to apply.
  const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label: scene.title || 'Figura generada', body: parts.join(''), standalone: false, className: 'anatomy-generated' });
  return { svg, layout };
}
