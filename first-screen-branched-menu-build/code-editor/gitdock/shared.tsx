// Piezas comunes de GitDock en el MCSI: textos en español de lo que gitdock dice en inglés (modos, compuertas, razones),
// fechas relativas, chips, copiar y descargar.
import React from 'react';

export const CATEGORIES = [
  ['engineering', 'Ingeniería'], ['agent-skill', 'Skill de agente'], ['long-memory', 'Memoria larga'],
  ['build-your-own-x', 'Construye tu propio X'], ['happier-ops', 'Happier ops'],
];
export const SOURCES = ['user', 'hashcod-mcsi', 'happier', 'build-your-own-x', 'LongMemory', 'mercury-agent-skills', 'gitlab', 'libvirt', 'qemu'];
export const MODES = [
  ['strict', 'Estricto', 'Solo lo vigente: sin reemplazar, confianza de 0,7 o más, con fuente si la pide y dentro de sus fechas.'],
  ['historical', 'Histórico', 'Lo que valía en una fecha, aunque después se reemplazara.'],
  ['associative', 'Asociativo', 'Todo, también lo viejo o dudoso, para explorar ideas (con avisos).'],
  ['world_grounded', 'Con fuente', 'Solo lo que tiene fuente verificada o un enlace https.'],
];
export const PRIVACY = [['public', 'Público'], ['private', 'Privado'], ['sensitive', 'Sensible']];
export const catLabel = c => CATEGORIES.find(x => x[0] === c)?.[1] || c;
export const modeLabel = m => MODES.find(x => x[0] === m)?.[1] || m;
export const privacyLabel = p => PRIVACY.find(x => x[0] === p)?.[1] || p;

const GATE = {
  'strict-verified': 'Vigente', 'strict-rejected': 'No vigente', historical: 'Válido en la fecha', superseded: 'Reemplazado',
  'historical-rejected': 'Fuera de fecha', associative: 'Asociativo', 'world-grounded': 'Con fuente', 'ungrounded-rejected': 'Sin fuente', 'privacy-denied': 'Privado',
};
export const gateLabel = l => GATE[l] || l;
const day = iso => { const t = Date.parse(iso); return t ? new Date(t).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : iso; };
const REASONS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^confidence>=0\.7$/, () => 'confianza de 0,7 o más'], [/^not-superseded$/, () => 'no está reemplazado'], [/^grounding-satisfied$/, () => 'tiene la fuente que pide'],
  [/^within-validity-window$/, () => 'dentro de sus fechas'], [/^valid-at-as-of$/, () => 'valía en esa fecha'], [/^associative-recall$/, () => 'recuerdo asociativo'],
  [/^includes-superseded$/, () => 'aunque está reemplazado'], [/^includes-low-confidence$/, () => 'aunque tiene poca confianza'], [/^includes-expired$/, () => 'aunque ya venció'],
  [/^grounded=true$/, () => 'fuente verificada'], [/^external-source-url$/, () => 'enlace a la fuente'],
  [/^superseded_by '(.+)'$/, m => `reemplazado por «${m[1]}»`], [/^confidence ([\d.]+) < 0\.7$/, m => `confianza ${String(m[1]).replace('.', ',')} (menos de 0,7)`],
  [/^requires_grounding=true/, () => 'pide una fuente y no la tiene'], [/^valid_from '(.+)' is after as_of$/, m => `todavía no vale (desde el ${day(m[1])})`],
  [/^(?:expired at valid_to|valid_to) '(.+)' (?:before|is before) as_of$/, m => `venció el ${day(m[1])}`], [/^world_grounded requires/, () => 'sin fuente verificada ni enlace https'],
  [/^privacy_level '(.+)' excluded/, m => `privacidad «${m[1]}»`],
];
export const reasonText = r => { for (const [re, f] of REASONS) { const m = re.exec(r); if (m) return f(m); } return r; };

export const ago = s => {
  const t = typeof s === 'number' ? (s < 1e12 ? s * 1000 : s) : Date.parse(s);
  if (!t) return 'sin usar';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  if (m < 1440) return `hace ${Math.round(m / 60)} h`;
  if (m < 43200) return `hace ${Math.round(m / 1440)} d`;
  return new Date(t).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const kb = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const num = n => Number(n || 0).toLocaleString('es-DO');

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { /* sin portapapeles */ } t.remove(); return ok;
  }
}
export function CopyButton({ text, label = 'Copiar', done = 'Copiado', className = 'hgd-btn hgd-btn--ghost' }) {
  const [ok, setOk] = React.useState(false);
  React.useEffect(() => { if (!ok) return undefined; const t = setTimeout(() => setOk(false), 1600); return () => clearTimeout(t); }, [ok]);
  return <button type="button" className={`${className}${ok ? ' is-done' : ''}`} onClick={async () => setOk(await copyText(text))}>{ok ? done : label}</button>;
}
export function download(name, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function GateChip({ gate }) {
  if (!gate) return null;
  return <span className={`hgdw-chip ${gate.allowed ? 'is-ok' : 'is-no'}`} title={gate.reasons.map(reasonText).join(' · ')}>{gateLabel(gate.label)}</span>;
}
export function Lock({ size = 12 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
}
/** Resalta los términos de la búsqueda sin HTML: el texto viene de la bóveda y se pinta como texto. */
export function Marked({ text, terms }) {
  if (!terms?.length) return text;
  const re = new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu');
  return String(text).split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

/** El título de un .md: «name:»/«title:» de la cabecera YAML, o el primer título del documento, o el nombre del archivo. */
export function gitdockTitle(name, doc) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(doc || '');
  const fromFront = front && /^(?:name|title):\s*["']?(.+?)["']?\s*$/mi.exec(front[1]);
  const heading = /^#{1,3}\s+(.+?)\s*#*\s*$/m.exec((doc || '').replace(/^---\r?\n[\s\S]*?\r?\n---/, ''));
  return (fromFront?.[1] || heading?.[1] || String(name || '').replace(/^.*\//, '').replace(/\.(md|markdown)$/i, '') || 'Documento').slice(0, 200);
}
