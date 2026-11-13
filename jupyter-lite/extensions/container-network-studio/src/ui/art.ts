// Original vector drawings used inside the tools: an isometric shipping container (a container of the design or the simulation),
// network devices per driver, an external host and the empty-state scene. Static SVG strings built from numbers and our own
// constants only (no user text goes in), so they can be inserted as markup.
const esc = (c: string) => /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : '#2BC9FF';

/** Isometric container: corrugated sides, doors, corner posts. `state` tints it (ok / blocked / unknown / idle). */
export function containerArt(color = '#2BC9FF', size = 56, state: 'idle' | 'ok' | 'blocked' | 'unknown' = 'idle'): string {
  const c = esc(state === 'ok' ? '#3CF2A0' : state === 'blocked' ? '#FF4D5E' : state === 'unknown' ? '#FFD23F' : color);
  const ribs = Array.from({ length: 7 }, (_, i) => `<path d="M${14 + i * 7} ${34 - i * 3.5} v22" stroke="${c}" stroke-opacity=".55" stroke-width="1.6"/>`).join('');
  return `<svg class="cns-art cns-art--container" viewBox="0 0 96 80" width="${size}" height="${Math.round(size * 80 / 96)}" aria-hidden="true" focusable="false">
<path d="M10 36 L60 11 L88 25 L38 50 Z" fill="${c}" fill-opacity=".28" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>
<path d="M10 36 L38 50 L38 74 L10 60 Z" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>
<path d="M38 50 L88 25 L88 49 L38 74 Z" fill="${c}" fill-opacity=".2" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>
${ribs}
<path d="M17 43 v19 M24 46.5 v19 M31 50 v18" stroke="${c}" stroke-width="1.6" stroke-opacity=".8"/>
<path d="M20.5 52 h0.01 M27.5 55.5 h0.01" stroke="${c}" stroke-width="3" stroke-linecap="round"/>
</svg>`;
}

const DRIVER_COLOR: Record<string, string> = { bridge: '#2BC9FF', macvlan: '#A97BFF', ipvlan: '#7C9CFF', ptp: '#3CF2A0', vlan: '#FF8A3D', 'host-device': '#FFD23F', dummy: '#9AA4B2', loopback: '#9AA4B2' };
export function driverColor(d: string): string { return DRIVER_COLOR[d] ?? '#2BC9FF'; }

/** A network device: a bar (the bridge/segment) with ports. */
export function networkArt(driver: string, size = 52): string {
  const c = driverColor(driver);
  return `<svg class="cns-art cns-art--network" viewBox="0 0 80 48" width="${size}" height="${Math.round(size * 48 / 80)}" aria-hidden="true" focusable="false">
<rect x="4" y="16" width="72" height="18" rx="6" fill="${c}" fill-opacity=".18" stroke="${c}" stroke-width="2.2"/>
${[14, 28, 42, 56, 66].map(x => `<circle cx="${x}" cy="25" r="2.6" fill="${c}"/>`).join('')}
<path d="M14 16 V6 M40 16 V4 M66 16 V6" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-opacity=".7"/>
<path d="M40 34 V44" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-opacity=".7"/>
</svg>`;
}

export function externalArt(size = 48): string {
  return `<svg class="cns-art cns-art--external" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" focusable="false">
<circle cx="24" cy="24" r="18" fill="#9AA4B2" fill-opacity=".14" stroke="#9AA4B2" stroke-width="2.2"/>
<path d="M6 24 H42 M24 6 C15 16 15 32 24 42 M24 6 C33 16 33 32 24 42" stroke="#9AA4B2" stroke-width="1.8" fill="none"/>
</svg>`;
}

/** Empty-state scene: three containers on two networks, joined by dashed (logical) links. */
export function emptyScene(width = 260): string {
  const box = (x: number, y: number, c: string) => `<g transform="translate(${x} ${y}) scale(.62)">${containerArt(c, 96).replace(/<svg[^>]*>|<\/svg>/g, '')}</g>`;
  return `<svg class="cns-art cns-art--scene" viewBox="0 0 260 150" width="${width}" height="${Math.round(width * 150 / 260)}" aria-hidden="true" focusable="false">
<path d="M40 112 H220" stroke="#2BC9FF" stroke-width="3" stroke-linecap="round" stroke-opacity=".5"/>
<path d="M70 112 V86 M130 112 V70 M190 112 V86" stroke="#2BC9FF" stroke-width="2" stroke-dasharray="4 5" stroke-opacity=".7"/>
${box(38, 40, '#2BC9FF')}${box(98, 22, '#A97BFF')}${box(158, 40, '#3CF2A0')}
<circle cx="70" cy="112" r="4" fill="#2BC9FF"/><circle cx="130" cy="112" r="4" fill="#2BC9FF"/><circle cx="190" cy="112" r="4" fill="#2BC9FF"/>
</svg>`;
}
