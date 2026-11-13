// Draws the eight tool icons of Container Network Studio (src/icons/*.svg) in the visual language of Go Dev Studio and Vim Motion
// Studio: dark circular plate, faint rings, one distinctive colour per tool, rounded glowing vector strokes, legible at 16–22 px.
// Original artwork for this project. Run once; the SVGs are committed (scripts/gen-icons.cjs inlines them for JupyterLab).
const fs = require('fs'), path = require('path');
function icon(id, color, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <radialGradient id="bg-${id}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(256 248) rotate(90) scale(210)">
      <stop offset="0%" stop-color="#121A2B"/>
      <stop offset="100%" stop-color="#0A0F1A"/>
    </radialGradient>
    <filter id="glow-${id}" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="9" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <circle cx="256" cy="256" r="222" fill="#060A12"/>
  <circle cx="256" cy="256" r="188" fill="url(#bg-${id})"/>
  <circle cx="256" cy="256" r="188" fill="none" stroke="${color}" stroke-opacity="0.22" stroke-width="4"/>
  <circle cx="256" cy="256" r="160" fill="none" stroke="${color}" stroke-opacity="0.38" stroke-width="3"/>
  <g color="${color}" stroke="currentColor" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow-${id})">
${body.trim().split('\n').map(l => '    ' + l.trim()).join('\n')}
  </g>
</svg>
`;
}
const dot = (x, y, r = 13) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const ICONS = {
  'network-designer': ['#2BC9FF', `
    <path d="M168 196 L256 150 L344 196 L344 304 L256 350 L168 304 Z"/>
    <path d="M256 150 V250 M168 304 L256 250 L344 304"/>
    ${dot(168, 196)} ${dot(344, 196)} ${dot(256, 150)} ${dot(168, 304)} ${dot(344, 304)} ${dot(256, 350)}
    <circle cx="256" cy="250" r="20"/>`],
  'ip-manager': ['#3CF2A0', `
    <rect x="160" y="166" width="78" height="78" rx="14"/>
    <rect x="274" y="166" width="78" height="78" rx="14"/>
    <rect x="160" y="268" width="78" height="78" rx="14"/>
    <path d="M274 307 H352 M313 268 V346"/>
    ${dot(199, 205, 11)} ${dot(313, 205, 11)} ${dot(199, 307, 11)}`],
  'firewall-studio': ['#FF8A3D', `
    <path d="M256 146 L346 180 V254 C346 307 308 345 256 366 C204 345 166 307 166 254 V180 Z"/>
    <path d="M208 226 H304 M208 266 H304 M232 226 V266 M280 266 V306 M208 306 H304"/>`],
  'network-monitor': ['#FFD23F', `
    <path d="M150 262 H204 L228 206 L262 318 L292 232 L312 262 H362"/>
    <path d="M178 330 A112 112 0 0 1 334 330" stroke-opacity="0.65"/>
    ${dot(362, 262)} ${dot(150, 262)}`],
  'cni-editor': ['#A97BFF', `
    <path d="M214 160 C186 160 186 176 186 206 V234 C186 250 172 256 158 256 C172 256 186 262 186 278 V306 C186 336 186 352 214 352"/>
    <path d="M298 160 C326 160 326 176 326 206 V234 C326 250 340 256 354 256 C340 256 326 262 326 278 V306 C326 336 326 352 298 352"/>
    <path d="M226 228 H286 M226 284 H270"/>
    ${dot(256, 256, 11)}`],
  'network-simulator': ['#FF5C8A', `
    <ellipse cx="256" cy="256" rx="104" ry="46" transform="rotate(-30 256 256)"/>
    <ellipse cx="256" cy="256" rx="104" ry="46" transform="rotate(30 256 256)"/>
    <rect x="232" y="232" width="48" height="48" rx="10"/>
    ${dot(346, 204)} ${dot(166, 308)} ${dot(346, 308, 10)}`],
  'connectivity-inspector': ['#22E3C4', `
    <circle cx="236" cy="236" r="72"/>
    <path d="M288 288 L352 352"/>
    <path d="M204 236 H268 M236 204 V268" stroke-opacity="0.8"/>
    ${dot(204, 236, 11)} ${dot(268, 236, 11)}`],
  'diagnostics-center': ['#FF4D5E', `
    <circle cx="256" cy="256" r="94"/>
    <circle cx="256" cy="256" r="46" stroke-opacity="0.7"/>
    <path d="M256 256 L322 190"/>
    <path d="M256 150 V172 M362 256 H340 M256 362 V340 M150 256 H172"/>
    ${dot(256, 256, 12)} ${dot(300, 226, 10)}`],
};
for (const [id, [color, body]] of Object.entries(ICONS)) fs.writeFileSync(path.join(__dirname, '..', 'src', 'icons', `${id}.svg`), icon(id, color, body));
console.log(Object.keys(ICONS).length + ' icons');
