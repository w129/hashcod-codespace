import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder, motion } from 'motion/react';
import { Accordion, AccordionContent, AccordionHeader, AccordionItem, AccordionTrigger } from './animate-ui/accordion';
import { Progress, ProgressIndicator } from './animate-ui/progress';
import Camera from './Camera.tsx';
import { ACCEPT, LIMITS, preparePage } from './image.js';
import { isPdf, pdfToImages } from './pdfinput.js';
import { LANGS, recognize } from './ocr.js';
import { buildPdf } from './pdf.js';
import { Sketch, SketchAlert, SketchBadge, SketchButton, SketchCard, SketchCheckbox, SketchDivider, SketchKbd, SketchSelect, SketchSteps, SketchUnderline } from './Sketch.tsx';

const mb = bytes => (bytes / 1048576).toLocaleString('es', { maximumFractionDigits: 1 }) + ' MB';
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
function download(name, blob) { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); }
let counter = 0;

export default function App() {
  const [pages, setPages] = useState([]);
  const [langs, setLangs] = useState(['spa']), [enhance, setEnhance] = useState(true), [quality, setQuality] = useState('medium'), [pdfSize, setPdfSize] = useState('fit');
  const [phase, setPhase] = useState('idle');                                   // idle | working | done
  const [progress, setProgress] = useState({ fraction: 0, status: '', page: 0, pages: 0 });
  const [result, setResult] = useState(null);                                   // { pdf: Blob, name, text, pages: [{ text, confidence }], confidence }
  const [error, setError] = useState(''), [note, setNote] = useState(''), [tab, setTab] = useState('text'), [drag, setDrag] = useState(false);
  const [reading, setReading] = useState(null), [camera, setCamera] = useState(false);
  const abort = useRef(null), files = useRef(null), phone = useRef(null), pagesRef = useRef(pages);
  pagesRef.current = pages;

  useEffect(() => () => pagesRef.current.forEach(p => URL.revokeObjectURL(p.url)), []);

  const addFiles = useCallback(async (list: ArrayLike<File> | null) => {
    setError(''); setNote('');
    const msg = []; let skipped = 0, big = 0;
    const room = () => LIMITS.pages - pagesRef.current.length;
    const accepted = [];
    for (const file of Array.from(list ?? [])) {
      if (isPdf(file)) { accepted.push(file); continue; }
      if (!ACCEPT.test(file.type || '')) { skipped++; continue; }
      if (file.size > LIMITS.fileBytes) { big++; continue; }
      accepted.push(file);
    }
    const entries = []; let dropped = 0;
    const push = async file => {
      if (entries.length + pagesRef.current.length >= LIMITS.pages) { dropped++; return; }
      try { const bmp = await createImageBitmap(file); bmp.close?.(); } catch { skipped++; return; }
      entries.push({ id: 'p' + (++counter), name: file.name || `página ${counter}`, blob: file, url: URL.createObjectURL(file), rotation: 0 });
    };
    for (const file of accepted) {
      if (isPdf(file)) {
        if (room() - entries.length <= 0) { dropped++; continue; }
        try {
          setReading({ name: file.name, done: 0, total: 0 });
          const { files, total } = await pdfToImages(file, { limit: room() - entries.length, onPage: (done, count) => setReading({ name: file.name, done, total: count }) } as any);
          for (const f of files) await push(f);
          if (total > files.length) msg.push(`«${file.name}» tiene ${total} páginas: se añadieron las ${files.length} primeras (máximo ${LIMITS.pages}).`);
        } catch (e) { msg.push(e?.message || `«${file.name}» no se pudo leer.`); } finally { setReading(null); }
      } else await push(file);
    }
    if (entries.length) { setPages(list => [...list, ...entries]); setResult(null); setPhase('idle'); }
    if (dropped) msg.push(`Máximo ${LIMITS.pages} páginas: sobraron ${dropped}.`);
    if (skipped) msg.push(`${skipped} archivo(s) no son imágenes ni PDF legibles (usa JPG, PNG, WebP o PDF).`);
    if (big) msg.push(`${big} archivo(s) pesan más de ${mb(LIMITS.fileBytes)}.`);
    if (msg.length) setNote(msg.join(' '));
  }, []);
  useEffect(() => {
    const onPaste = e => { const f = e.clipboardData?.files; if (f?.length) { e.preventDefault(); addFiles(f); } };
    window.addEventListener('paste', onPaste); return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  const rotate = (id, d) => { setPages(list => list.map(p => (p.id === id ? { ...p, rotation: (p.rotation + d + 360) % 360 } : p))); setResult(null); setPhase('idle'); };
  const remove = id => { setPages(list => { const gone = list.find(p => p.id === id); if (gone) URL.revokeObjectURL(gone.url); return list.filter(p => p.id !== id); }); setResult(null); setPhase('idle'); };
  const move = (id, d) => setPages(list => { const i = list.findIndex(p => p.id === id), j = i + d; if (i < 0 || j < 0 || j >= list.length) return list; const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; return next; });
  const clearAll = () => { pagesRef.current.forEach(p => URL.revokeObjectURL(p.url)); setPages([]); setResult(null); setPhase('idle'); setNote(''); setError(''); };
  const toggleLang = code => setLangs(list => (list.includes(code) ? (list.length > 1 ? list.filter(c => c !== code) : list) : [...list, code]));

  const run = async () => {
    if (!pages.length || phase === 'working' || reading) return;
    setError(''); setNote(''); setResult(null); setPhase('working'); setProgress({ fraction: 0, status: 'Preparando las páginas', page: 1, pages: pages.length });
    const ctl = new AbortController(); abort.current = ctl;
    const prepared = [], snapshot = pages;
    try {
      const results = await recognize(snapshot.length, async i => {
        const page = await preparePage(snapshot[i].blob, { rotation: snapshot[i].rotation, enhance, quality });
        prepared[i] = { jpeg: page.jpeg, width: page.width, height: page.height };
        return page.png;
      }, { langs, signal: ctl.signal, onProgress: setProgress } as any);
      setProgress({ fraction: 1, status: 'Creando el PDF', page: snapshot.length, pages: snapshot.length });
      const bytes = await buildPdf(prepared.map((p, i) => ({ ...p, words: results[i].words })), { size: pdfSize, title: 'Documento escaneado' });
      const text = results.map(r => r.text).join('\n\n');
      const avg = Math.round(results.reduce((n, r) => n + r.confidence, 0) / results.length);
      setResult({ pdf: new Blob([bytes as BlobPart], { type: 'application/pdf' }), name: `escaneo-${stamp()}`, text, pages: results.map(r => ({ text: r.text, confidence: r.confidence })), confidence: avg });
      setPhase('done'); setTab('text');
    } catch (e) {
      setPhase('idle');
      if (e?.name !== 'AbortError') setError('No se pudo completar el reconocimiento: ' + (e?.message || 'error desconocido') + '. Prueba con menos páginas o con calidad «Baja».');
      else setNote('Reconocimiento cancelado.');
    } finally { abort.current = null; }
  };
  const cancel = () => abort.current?.abort();
  const copy = async () => { try { await navigator.clipboard.writeText(result.text); setNote('Texto copiado.'); } catch { setNote('No se pudo copiar; selecciona el texto y usa Ctrl+C.'); } };

  const steps = useMemo(() => [
    { label: 'Añade páginas', state: pages.length ? 'done' : 'current' },
    { label: 'Reconoce', state: phase === 'working' ? 'current' : phase === 'done' ? 'done' : pages.length ? 'current' : 'todo' },
    { label: 'Descarga', state: phase === 'done' ? 'current' : 'todo' },
  ], [pages.length, phase]);
  const working = phase === 'working', percent = Math.round(progress.fraction * 100);

  return <div className="ocr-app" onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDrag(true); } }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false); }}
    onDrop={e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); } }}>
    <header className="ocr-head">
      <div>
        <h1><SketchUnderline>Escáner OCR</SketchUnderline></h1>
        <p className="ocr-sub">Convierte fotos y escaneos de páginas en un <strong>PDF con texto seleccionable</strong>.</p>
      </div>
      <SketchBadge>Tesseract · 100 % en tu navegador</SketchBadge>
    </header>
    <SketchSteps steps={steps} />

    <SketchCard dashed className={`ocr-drop${drag ? ' is-drag' : ''}`} aria-label="Zona para añadir páginas">
      <p className="ocr-drop-title">{drag ? 'Suelta las imágenes aquí' : 'Arrastra aquí tus fotos o escaneos'}</p>
      <div className="ocr-actions">
        <SketchButton onClick={() => files.current?.click()} disabled={working || !!reading}>Elegir imágenes o PDF</SketchButton>
        <SketchButton variant="scribble" onClick={() => setCamera(v => !v)} disabled={working || !!reading} aria-pressed={camera}>{camera ? 'Cerrar la cámara' : 'Cámara en vivo'}</SketchButton>
        <SketchButton variant="ghost" onClick={() => phone.current?.click()} disabled={working || !!reading}>Foto con el móvil</SketchButton>
        {pages.length > 0 && <SketchButton variant="ghost" onClick={clearAll} disabled={working}>Vaciar</SketchButton>}
      </div>
      <p className="ocr-hint">También puedes pegar con <SketchKbd>Ctrl</SketchKbd> + <SketchKbd>V</SketchKbd>. Hasta {LIMITS.pages} páginas (imágenes de {mb(LIMITS.fileBytes)}, PDF de 60 MB). Nada sale de tu equipo.</p>
      <input ref={files} type="file" accept="image/*,application/pdf,.pdf" multiple hidden data-testid="files" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={phone} type="file" accept="image/*" capture="environment" hidden onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
    </SketchCard>

    {camera && <Camera onCapture={addFiles} onClose={() => setCamera(false)} />}
    {reading && <SketchAlert>Leyendo «{reading.name}»{reading.total ? ` · página ${reading.done} de ${reading.total}` : '…'}</SketchAlert>}
    {note && <SketchAlert>{note}</SketchAlert>}
    {error && <SketchAlert tone="error">{error}</SketchAlert>}

    {pages.length > 0 && <section aria-label="Páginas">
      <h2 className="ocr-h2">Páginas <span className="ocr-count">{pages.length}</span></h2>
      <Reorder.Group axis="x" values={pages} onReorder={setPages} className="ocr-pages" as="ol">
        <AnimatePresence initial={false}>
          {pages.map((p, i) => <Reorder.Item key={p.id} value={p} as="li" className="ocr-page" layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} dragListener={!working}>
            <Sketch className="ocr-thumb" fill="paper" ink="pencil"><img src={p.url} alt={`Página ${i + 1}`} draggable={false} style={{ transform: `rotate(${p.rotation}deg)`, maxWidth: p.rotation % 180 ? 120 : '100%', maxHeight: p.rotation % 180 ? 120 : '100%' }} /></Sketch>
            <span className="ocr-page-n">{i + 1}</span>
            <div className="ocr-page-tools" role="group" aria-label={`Página ${i + 1}`}>
              <button type="button" aria-label="Girar a la izquierda" title="Girar a la izquierda" disabled={working} onClick={() => rotate(p.id, -90)}>↺</button>
              <button type="button" aria-label="Girar a la derecha" title="Girar a la derecha" disabled={working} onClick={() => rotate(p.id, 90)}>↻</button>
              <button type="button" aria-label="Mover antes" title="Mover antes" disabled={working || i === 0} onClick={() => move(p.id, -1)}>←</button>
              <button type="button" aria-label="Mover después" title="Mover después" disabled={working || i === pages.length - 1} onClick={() => move(p.id, 1)}>→</button>
              <button type="button" aria-label="Quitar página" title="Quitar" disabled={working} onClick={() => remove(p.id)}>✕</button>
            </div>
          </Reorder.Item>)}
        </AnimatePresence>
      </Reorder.Group>
    </section>}

    <Accordion type="single" collapsible className="ocr-options">
      <AccordionItem value="options" className="ocr-options-item">
        <AccordionHeader><AccordionTrigger className="ocr-options-trigger">Opciones <span aria-hidden="true">▾</span></AccordionTrigger></AccordionHeader>
        <AccordionContent className="ocr-options-body">
          <div className="ocr-options-grid">
            <fieldset className="ocr-langs"><legend>Idioma del texto</legend>
              <div className="ocr-langs-list">{LANGS.map(l => <SketchCheckbox key={l.code} id={`lang-${l.code}`} label={l.name} checked={langs.includes(l.code)} onCheckedChange={() => toggleLang(l.code)} />)}</div>
            </fieldset>
            <div className="ocr-opts-col">
              <SketchCheckbox id="enhance" label="Limpiar el escaneo (grises y contraste)" checked={enhance} onCheckedChange={setEnhance} />
              <SketchSelect id="quality" label="Calidad de la imagen en el PDF" value={quality} onChange={setQuality} options={[{ value: 'high', label: 'Alta (pesa más)' }, { value: 'medium', label: 'Media' }, { value: 'low', label: 'Baja (pesa menos)' }]} />
              <SketchSelect id="size" label="Tamaño de página del PDF" value={pdfSize} onChange={setPdfSize} options={[{ value: 'fit', label: 'Ajustar a cada imagen' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Carta' }]} />
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>

    <div className="ocr-run">
      <SketchButton onClick={run} disabled={!pages.length || working || !!reading} className="ocr-go">{working ? 'Reconociendo…' : 'Reconocer y crear PDF'}</SketchButton>
      {working && <SketchButton variant="ghost" onClick={cancel}>Cancelar</SketchButton>}
    </div>
    <AnimatePresence>
      {working && <motion.div className="ocr-progress" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
        <Sketch className="ocr-bar-frame" ink="pen">
          <Progress value={percent} className="ocr-bar" aria-label="Progreso del reconocimiento"><ProgressIndicator className="ocr-bar-fill" /></Progress>
        </Sketch>
        <p role="status" aria-live="polite" className="ocr-status">{percent} % · Página {progress.page} de {progress.pages} · {progress.status}</p>
      </motion.div>}
    </AnimatePresence>

    <AnimatePresence>
      {result && <motion.section className="ocr-result" aria-label="Resultado" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
        <SketchDivider />
        <SketchAlert>Listo: {pages.length} {pages.length === 1 ? 'página' : 'páginas'} · PDF de {mb(result.pdf.size)} · confianza media {result.confidence} %</SketchAlert>
        <div className="ocr-actions">
          <SketchButton onClick={() => download(result.name + '.pdf', result.pdf)}>Descargar PDF</SketchButton>
          <SketchButton variant="scribble" onClick={() => download(result.name + '.txt', new Blob([result.text], { type: 'text/plain;charset=utf-8' }))}>Descargar texto</SketchButton>
          <SketchButton variant="ghost" onClick={copy}>Copiar texto</SketchButton>
        </div>
        <div className="ocr-tabs" role="tablist">
          {[['text', 'Todo el texto'], ['pages', 'Por página']].map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>{n}{tab === k && <motion.span layoutId="ocr-tab-mark" className="ocr-tab-mark" />}</button>)}
        </div>
        {tab === 'text' && <Sketch as="div" className="ocr-text-frame" fill="paper" ink="pencil"><textarea className="ocr-text" readOnly value={result.text} aria-label="Texto reconocido" /></Sketch>}
        {tab === 'pages' && <Accordion type="multiple" className="ocr-pages-text">
          {result.pages.map((r, i) => <AccordionItem key={i} value={'t' + i} className="ocr-pt-item">
            <AccordionHeader><AccordionTrigger className="ocr-pt-trigger">Página {i + 1} <SketchBadge>{r.confidence} %</SketchBadge></AccordionTrigger></AccordionHeader>
            <AccordionContent><pre className="ocr-pt-body">{r.text || '(sin texto reconocido)'}</pre></AccordionContent>
          </AccordionItem>)}
        </Accordion>}
      </motion.section>}
    </AnimatePresence>

    <footer className="ocr-foot">
      <p>Motor: Tesseract OCR (github.com/tesseract-ocr/tesseract, Apache-2.0) compilado a WebAssembly con tesseract.js. Las imágenes, el texto y el PDF se quedan en este navegador. Licencias: archivo NOTICES.txt de esta herramienta.</p>
    </footer>
  </div>;
}
