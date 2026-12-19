import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Checkbox } from './animate-ui/checkbox-radix';
import { Progress } from './animate-ui/progress-radix';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import { pdfEngine } from './FilePreview';
import NotebookIcon from './NotebookIcon';
import './tokenization.css';
import './pdf-extract.css';
import './notebook.css';

// Cuaderno de IA (Toolbook 1-1). Ideas adapted from Open Notebook (MIT): chat grounded on chosen sources
// with citations, one-click transformations, notes, and a server-configured model. No self-service API
// key entry anymore: a visitor contacts DIKTATCART on WhatsApp first and gets set up from there.
const NOTEBOOK_AI_WHATSAPP_URL = 'https://wa.me/18294721257?text=' + encodeURIComponent('Hola DIKTATCART. Quiero empezar a usar el Cuaderno de IA de Hashcod Codespace.');
function WhatsAppMark() {
  return (
    <svg className="hnb-whatsapp-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#eceff1" d="m20.52 3.449c-2.28-2.204-5.28-3.449-8.475-3.449-9.17 0-14.928 9.935-10.349 17.838l-1.696 6.162 6.335-1.652c2.76 1.491 5.021 1.359 5.716 1.447 10.633 0 15.926-12.864 8.454-20.307z" />
      <path fill="#4caf50" d="m12.067 21.751-.006-.001h-.016c-3.182 0-5.215-1.507-5.415-1.594l-3.75.975 1.005-3.645-.239-.375c-.99-1.576-1.516-3.391-1.516-5.26 0-8.793 10.745-13.19 16.963-6.975 6.203 6.15 1.848 16.875-7.026 16.875z" />
      <path fill="#fafafa" d="m17.507 14.307-.009.075c-.301-.15-1.767-.867-2.04-.966-.613-.227-.44-.036-1.617 1.312-.175.195-.349.21-.646.075-.3-.15-1.263-.465-2.403-1.485-.888-.795-1.484-1.77-1.66-2.07-.293-.506.32-.578.878-1.634.1-.21.049-.375-.025-.524-.075-.15-.672-1.62-.922-2.206-.24-.584-.487-.51-.672-.51-.576-.05-.997-.042-1.368.344-1.614 1.774-1.207 3.604.174 5.55 2.714 3.552 4.16 4.206 6.804 5.114.714.227 1.365.195 1.88.121.574-.091 1.767-.721 2.016-1.426.255-.705.255-1.29.18-1.425-.074-.135-.27-.21-.57-.345z" />
    </svg>
  );
}
const MAX_SOURCES = 8;
const MAX_SOURCE_CHARS = 60000;
const MAX_TOTAL_CHARS = 150000;
const PDF_PAGE_LIMIT = 80;
const TEXT_EXT = /^(txt|md|markdown|csv|tsv|json|xml|html?|log|ya?ml|ini|toml|js|ts|jsx|tsx|py|php|java|c|cpp|go|rs|sql|css)$/;

const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'], hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'], hint: 'sk-…' },
  openrouter: { label: 'OpenRouter (cientos de modelos)', model: 'openai/gpt-4o-mini', models: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-5-5', 'google/gemini-2.0-flash-001'], hint: 'sk-or-…' },
};
const TRANSFORMS = [
  { id: 'summary', label: 'Resumen' },
  { id: 'keypoints', label: 'Puntos clave' },
  { id: 'study', label: 'Guía de estudio' },
  { id: 'glossary', label: 'Glosario' },
];

const kb = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

async function pdfText(blob) {
  const engine = await pdfEngine();
  const task = engine.load(new Uint8Array(await blob.arrayBuffer()));
  try {
    const doc = await task.promise;
    let text = '';
    for (let n = 1; n <= Math.min(doc.numPages, PDF_PAGE_LIMIT) && text.length < MAX_SOURCE_CHARS; n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      text += content.items.map(item => item.str).join(' ') + '\n\n';
    }
    return text;
  } finally { task.destroy?.().catch?.(() => {}); }
}

// Turns a verified file blob into plain text, or throws a user-facing reason.
async function extractText(file, blob) {
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  let text;
  if (ext === 'pdf' || blob.type === 'application/pdf') text = await pdfText(blob);
  else if (TEXT_EXT.test(ext) || blob.type.startsWith('text/')) {
    text = await blob.text();
    if (/^html?$/.test(ext)) text = new DOMParser().parseFromString(text, 'text/html').body.textContent || '';
  } else throw new Error('Formato no compatible (usa PDF, texto, Markdown, CSV, JSON o HTML).');
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error('No se encontró texto en este archivo (¿es un PDF escaneado?).');
  return { text: text.slice(0, MAX_SOURCE_CHARS), truncated: text.length > MAX_SOURCE_CHARS };
}

async function api(path, options: Record<string, any> = {}): Promise<any> {
  const response = await fetch('/api/notebook-ai/' + path, {
    credentials: 'same-origin', cache: 'no-store', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  let data: any = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la solicitud.'), { code: data.code, status: response.status });
  return data;
}

export default function NotebookTool({ files, loading, onRefresh, onPublish, onClose }) {
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(['ai']);
  const [sources, setSources] = useState<Record<string, any>>({});
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const dialog = useRef(null), alive = useRef(true), end = useRef(null);
  const reduce = useReducedMotion();

  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  useEffect(() => {
    api('status').then(data => {
      if (!alive.current) return;
      setStatus(data);
      if (data.configured) setOpen(['sources']);
    }).catch(() => { if (alive.current) setStatus({ configured: false }); });
    onRefresh?.();
  }, []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages, busy]);

  const ready = Object.entries(sources).filter(([, s]) => s.status === 'ready');
  const chars = ready.reduce((sum, [, s]) => sum + s.text.length, 0);
  const configured = Boolean(status?.configured);
  const minutes = status?.expiresAt ? Math.max(0, Math.round((status.expiresAt * 1000 - now) / 60000)) : 0;
  const canAsk = configured && ready.length > 0 && !busy;


  async function toggleSource(file, checked) {
    if (!checked) { setSources(current => { const next = { ...current }; delete next[file.id]; return next; }); return; }
    if (Object.keys(sources).length >= MAX_SOURCES) { setError(`Máximo ${MAX_SOURCES} fuentes a la vez.`); return; }
    setError('');
    setSources(current => ({ ...current, [file.id]: { status: 'loading', text: '' } }));
    try {
      const vault = window.HashcodFileVaultTotp;
      if (!vault?.preview) throw new Error('La verificación de archivos no está lista. Recarga la página.');
      const blob = await vault.preview(file); // asks for the file code
      if (!blob) throw Object.assign(new Error(''), { cancelled: true });
      const result = await extractText(file, blob);
      if (alive.current) setSources(current => (current[file.id] ? { ...current, [file.id]: { status: 'ready', ...result } } : current));
    } catch (reason) {
      if (!alive.current) return;
      if (reason.cancelled) { setSources(current => { const next = { ...current }; delete next[file.id]; return next; }); return; }
      setSources(current => ({ ...current, [file.id]: { status: 'error', text: '', error: reason.message || 'No se pudo leer el archivo.' } }));
    }
  }

  async function ask(body, userLabel) {
    if (!canAsk) return;
    if (chars > MAX_TOTAL_CHARS) { setError('Hay demasiado texto seleccionado. Quita alguna fuente.'); return; }
    const payload = { ...body, sources: ready.map(([id, s]) => ({ title: files.find(f => String(f.id) === String(id))?.name || 'Fuente', text: s.text })),
      history: messages.slice(-8).map(m => ({ role: m.role, content: m.content })) };
    setBusy(true); setError(''); setNotice('');
    setMessages(current => [...current, { role: 'user', content: userLabel }]);
    try {
      const data = await api('chat', { method: 'POST', body: JSON.stringify(payload) });
      if (!alive.current) return;
      setMessages(current => [...current, { role: 'assistant', content: data.answer, sources: data.sources }]);
      setStatus(current => ({ ...current, expiresAt: data.expiresAt }));
    } catch (reason) {
      if (!alive.current) return;
      setError(reason.message);
      if (reason.code === 'no_key' || reason.code === 'key_rejected') { setStatus({ configured: false }); setOpen(['ai']); }
    } finally { if (alive.current) setBusy(false); }
  }

  function submit(event) {
    event.preventDefault();
    const text = input.trim();
    if (!text || !canAsk) return;
    setInput('');
    ask({ mode: 'chat', message: text }, text);
  }

  async function saveNote(message, index) {
    const stamp = new Date().toISOString().slice(0, 10);
    const stored = await onPublish(new File([message.content], `nota-cuaderno-${stamp}-${index + 1}.md`, { type: 'text/markdown' }));
    if (!alive.current) return;
    if (stored) setNotice('Nota guardada en Files.'); else setError('No se guardó la nota. Revisa el aviso de Files e inténtalo de nuevo.');
  }

  const used = Math.min(100, Math.round((chars / MAX_TOTAL_CHARS) * 100));

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <motion.section ref={dialog} id="d5NotebookTool" className="htk-shell hpx hnb" role="dialog" aria-modal="true" aria-labelledby="hnb-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}
      onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.preventDefault(); onClose(); } }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><NotebookIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Toolbook</span><h2 id="hnb-title">Cuaderno de IA</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" disabled={busy} onClick={onClose}>×</button>
      </header>
      {error && <p className="htk-error" role="alert">{error}</p>}
      {notice && <p className="htk-notice" role="status">{notice}</p>}
      <div className="hnb-body">
        <Accordion type="multiple" value={open} onValueChange={setOpen} className="hnb-panels">
          <AccordionItem value="ai">
            <AccordionTrigger showArrow>Modelo de IA<span className="hpx-meta">{configured ? `${PROVIDERS[status.provider]?.label.split(' ')[0] || status.provider} · ${status.model} · ${minutes} min` : 'Sin conectar'}</span></AccordionTrigger>
            <AccordionContent keepRendered={false}>
              <a className="hnb-whatsapp" href={NOTEBOOK_AI_WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
                <span className="hnb-whatsapp-text">Contact us to get started</span>
                <WhatsAppMark />
              </a>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="sources">
            <AccordionTrigger showArrow>Fuentes de Files<span className="hpx-meta">{ready.length}/{MAX_SOURCES} listas</span></AccordionTrigger>
            <AccordionContent keepRendered={false}>
              <ul className="hnb-sources">
                {files.map(file => {
                  const source = sources[file.id];
                  return <li key={file.id}><label className="hpx-check"><Checkbox checked={Boolean(source)} onCheckedChange={value => toggleSource(file, value === true)} disabled={busy || source?.status === 'loading'} aria-label={`Usar ${file.name}`} />
                    <span className="hnb-file"><strong title={file.name}>{file.name}</strong><small>{kb(file.size || 0)}{source?.status === 'loading' ? ' · leyendo…' : source?.status === 'ready' ? ` · ${source.text.length.toLocaleString('es-DO')} caracteres${source.truncated ? ' (recortado)' : ''}` : ''}{source?.status === 'error' ? ` · ${source.error}` : ''}</small></span></label></li>;
                })}
              </ul>
              {loading && <p className="htk-muted">Cargando archivos…</p>}
              {!loading && !files.length && <p className="htk-muted">Todavía no hay archivos. Sube uno desde Files para analizarlo.</p>}
              <div className="hnb-meter"><Progress value={used} aria-label="Contexto usado" /><small>Contexto: {used} % del límite</small></div>
              <p className="htk-muted">Al elegir un archivo se te pedirá su código; el texto se lee en tu navegador y solo se envía al modelo al preguntar.</p>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
        <div className="hnb-transforms" role="group" aria-label="Transformaciones">
          {TRANSFORMS.map(t => <button key={t.id} type="button" className="htk-button" disabled={!canAsk} onClick={() => ask({ mode: 'transform', transform: t.id }, t.label)}>{t.label}</button>)}
        </div>
        <div className="hnb-chat" role="log" aria-live="polite" aria-label="Conversación">
          {!messages.length && <p className="htk-muted hnb-empty">{configured ? (ready.length ? 'Pregunta algo sobre tus fuentes o usa una transformación.' : 'Elige al menos una fuente de Files.') : 'Contáctanos por WhatsApp para empezar.'}</p>}
          {messages.map((message, index) => message.role === 'user'
            ? <div key={index} className="hnb-msg hnb-msg--user">{message.content}</div>
            : <div key={index} className="hnb-msg hnb-msg--ai">
              <div className="hnb-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown></div>
              <div className="hnb-msg-foot"><small>{message.sources.map((title, n) => `[${n + 1}] ${title}`).join(' · ')}</small>
                <button type="button" className="htk-button" disabled={busy} onClick={() => saveNote(message, index)}>Guardar nota en Files</button></div>
            </div>)}
          {busy && <div className="hnb-msg hnb-msg--ai hnb-thinking"><Progress value={60} aria-label="Pensando" /></div>}
          <span ref={end} />
        </div>
      </div>
      <form className="htk-footer hnb-ask" onSubmit={submit}>
        <textarea rows={2} maxLength={4000} placeholder={canAsk ? 'Pregunta sobre tus fuentes…' : 'Conecta la IA y elige fuentes para preguntar'} value={input} disabled={!canAsk}
          onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(event); } }} />
        <button type="submit" className="htk-button htk-button--primary" disabled={!canAsk || !input.trim()}>Enviar</button>
      </form>
    </motion.section>
  </div>, document.body);
}
