// Vista de «hashcod ver "archivo"» en la consola de Hashcod Command.
// Diseño derivado del panel de vista previa y del panel de metadatos de superfile (github.com/yorukot/superfile, MIT):
// paneles con borde redondeado y el título incrustado en el borde, números de línea atenuados y una lista clave/valor.
// Adaptado a los colores de la consola (hashcod-command.css), en español y como texto plano: nada del archivo se interpreta.
import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, FileText, ShieldAlert, ShieldCheck } from 'lucide-react';

const PAGE_LINES = 120;
export function formatBytes(size) {
  const n = Number(size) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB']; let value = n / 1024, i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toLocaleString('es', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[i]}`;
}
export function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

// Revisión del archivo, como el «Worth a look» de LazaScope (github.com/kimineechan/LazaScope, MIT): huella SHA-256, lo que
// llama la atención con su motivo escrito y, si se quiere, buscar la huella en VirusTotal (se envía la huella, nunca el archivo).
// Es una lectura, no un veredicto: nada se ejecutó.
export function FileReview({ review }) {
  const [copied, setCopied] = useState(false);
  async function copy() { try { await navigator.clipboard.writeText(review.sha256); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sin permiso */ } }
  return <section className={`hcfv-panel hcfv-review${review.notable ? ' is-notable' : ''}`} aria-label="Revisión del archivo">
    <span className="hcfv-legend">{review.notable ? <ShieldAlert size={12} aria-hidden="true" /> : <ShieldCheck size={12} aria-hidden="true" />}Revisión</span>
    <p className="hcfv-review-verdict"><strong>{review.notable ? 'Vale la pena mirarlo' : 'Nada llamativo'}</strong>{review.notable ? ' — lo que se vio y por qué:' : review.script ? ' — en sus órdenes no se vio nada de lo que se busca.' : ' — el contenido coincide con su nombre.'}</p>
    {(review.notes.length > 0 || review.signs.length > 0) && <ul>{[...review.notes, ...review.signs].map(item => <li key={item}>{item}</li>)}</ul>}
    <div className="hcfv-hash"><span>SHA-256</span><code title={review.sha256}>{review.sha256}</code>
      <button type="button" onClick={copy} aria-label="Copiar la huella SHA-256">{copied ? <Check size={12} /> : <Copy size={12} />}</button>
      <a href={`https://www.virustotal.com/gui/file/${review.sha256}`} target="_blank" rel="noopener noreferrer">Buscar la huella en VirusTotal<ExternalLink size={11} aria-hidden="true" /></a></div>
    <small>Es una lectura, no un veredicto: no se ejecutó nada. VirusTotal recibe solo la huella, nunca el archivo.</small>
  </section>;
}

export default function FileTextViewer({ viewer }) {
  const lines = useMemo(() => viewer.text.replace(/\n+$/, '').split('\n'), [viewer.text]);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE_LINES));
  const [page, setPage] = useState(0), [copied, setCopied] = useState(false);
  const start = page * PAGE_LINES, slice = lines.slice(start, start + PAGE_LINES);
  const empty = !viewer.text.trim();
  async function copy() {
    try { await navigator.clipboard.writeText(viewer.text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sin permiso de portapapeles */ }
  }
  const meta = [['Nombre', viewer.name], ['Formato', viewer.format || '—'], ['Tamaño', formatBytes(viewer.size)], ['Subido', formatDate(viewer.uploadedAt)],
    ['Líneas', lines.length.toLocaleString('es')], ['Palabras', viewer.words.toLocaleString('es')], ...(viewer.pages ? [['Páginas', String(viewer.pages)]] : [])];
  return <div className="hcfv">
    <section className="hcfv-panel hcfv-preview" aria-label={`Contenido de ${viewer.name}`}>
      <span className="hcfv-legend"><FileText size={12} aria-hidden="true" />{viewer.name}</span>
      {empty ? <p className="hcfv-empty">El archivo no tiene texto que mostrar{viewer.format ? ` (${viewer.format})` : ''}.</p>
        : <div className="hcfv-lines" tabIndex={0} role="region" aria-label={`Líneas ${start + 1} a ${start + slice.length} de ${lines.length}`}>
          {slice.map((line, i) => <div className="hcfv-line" key={start + i}><span className="hcfv-ln" aria-hidden="true">{start + i + 1}</span><span className="hcfv-text">{line || ' '}</span></div>)}
        </div>}
    </section>
    <section className="hcfv-panel hcfv-meta" aria-label="Metadatos del archivo">
      <span className="hcfv-legend">Metadatos</span>
      <dl>{meta.map(([key, value]) => <div key={key}><dt>{key}</dt><dd title={value}>{value}</dd></div>)}</dl>
    </section>
    {viewer.review && <FileReview review={viewer.review} />}
    {(viewer.truncated || viewer.warnings.length > 0) && <ul className="hcfv-notes">
      {viewer.truncated && <li>Se muestra el primer mega de texto. Descarga el archivo desde Files para verlo completo.</li>}
      {viewer.warnings.map(item => <li key={item}>{item}</li>)}
    </ul>}
    <div className="hcfv-bar">
      <div className="hcfv-pager" role="group" aria-label="Páginas del archivo">
        <button type="button" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} aria-label="Página anterior"><ChevronLeft size={14} /></button>
        <span aria-live="polite">Página {page + 1} de {pages} · líneas {lines.length ? start + 1 : 0}–{start + slice.length} de {lines.length.toLocaleString('es')}</span>
        <button type="button" onClick={() => setPage(p => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1} aria-label="Página siguiente"><ChevronRight size={14} /></button>
      </div>
      <button type="button" className="hcfv-copy" onClick={copy} disabled={empty}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copiado' : 'Copiar texto'}</button>
    </div>
  </div>;
}
