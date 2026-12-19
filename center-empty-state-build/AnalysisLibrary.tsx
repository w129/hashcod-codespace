import React, { useEffect, useId, useRef, useState } from 'react';
import { Dialog, Tabs } from 'radix-ui';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, BookOpen, Check, ImagePlus, Search, Send, X } from 'lucide-react';
import type { Transition } from 'motion/react';
import AnalysisIcon, { AnalysisCreateIcon } from './AnalysisIcon';
import { LIMITS, listAnalyses, saveAnalysis } from './analysis-store';
import './analysis-library.css';

const blank = () => ({ title: '', summary: '', description: '', image: '' });
const spring: Transition = { type: 'spring', stiffness: 200, damping: 24 };
const normalizeSearch = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function Cover({ image, title, layoutId, large = false }: { image: string; title: string; layoutId?: string; large?: boolean }) {
  return <motion.div layoutId={layoutId} className={`hal-cover${large ? ' hal-cover--large' : ''}`}>
    {image ? <img src={image} alt={`Imagen de ${title || 'la ficha'}`} /> : <AnalysisIcon width={large ? 56 : 23} height={large ? 56 : 23} />}
  </motion.div>;
}

function PostButton({ busy, disabled, posted, reduce }) {
  const text = posted ? 'Publicado' : busy ? 'Guardando…' : 'Post';
  return <motion.button type="submit" className="hal-post" disabled={disabled || busy || posted}
    whileHover={reduce ? undefined : { scale: 1.02 }} whileTap={reduce ? undefined : { scale: .97 }}
    animate={{ backgroundColor: posted ? '#15803d' : '#171717' }} aria-label={text}>
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={posted ? 'check' : 'send'} className="hal-post-icon" aria-hidden="true"
        initial={reduce ? false : { opacity: 0, scale: .25, filter: 'blur(4px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
        exit={{ opacity: 0, scale: .25 }} transition={{ duration: reduce ? 0 : .2 }}>
        {posted ? <Check size={16} /> : <Send size={16} />}
      </motion.span>
    </AnimatePresence>
    <span className="hal-post-text" aria-hidden="true"><AnimatePresence mode="popLayout" initial={false}>
      {text.split('').map((char, index) => <motion.span key={`${text}-${index}`} layout={!reduce}
        initial={reduce ? false : { opacity: 0, y: 5, scale: .7 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -5, scale: .7 }} transition={{ duration: reduce ? 0 : .2, delay: reduce ? 0 : .025 * index }}>{char === ' ' ? '\u00a0' : char}</motion.span>)}
    </AnimatePresence></span>
  </motion.button>;
}

export default function AnalysisLibrary({ onClose }) {
  const id = useId();
  const reduce = useReducedMotion();
  const [tab, setTab] = useState('library');
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(blank);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [posted, setPosted] = useState(null);
  const alive = useRef(true);
  const reading = useRef(null);
  const titleInput = useRef(null);
  const libraryTab = useRef(null);
  const opener = useRef<HTMLElement>(document.activeElement as HTMLElement);
  const detailOpener = useRef(null);
  const busy = saving || uploading;
  const transition: Transition = reduce ? { duration: 0 } : spring;

  async function load() {
    setLoading(true); setLoadError('');
    try { const data = await listAnalyses(); if (alive.current) setCards(data); }
    catch (reason) { if (alive.current) setLoadError(reason.message || 'No se pudo abrir la biblioteca.'); }
    finally { if (alive.current) setLoading(false); }
  }

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; reading.current?.abort(); };
  }, []);

  function update(field, value) { setDraft(current => ({ ...current, [field]: value })); setError(''); }

  function uploadImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > LIMITS.image || file.size === 0) {
      setError('Elige una imagen PNG, JPG o WebP de hasta 2 MB.'); return;
    }
    setUploading(true);
    const reader = new FileReader();
    reading.current = reader;
    reader.onerror = () => { if (alive.current) { setError('No se pudo leer la imagen. Inténtalo de nuevo.'); setUploading(false); } };
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        if (!alive.current) return;
        if (!image.naturalWidth || image.naturalWidth * image.naturalHeight > 32000000) setError('La imagen es demasiado grande. Usa una de hasta 32 megapíxeles.');
        else update('image', String(reader.result));
        setUploading(false);
      };
      image.onerror = () => { if (alive.current) { setError('El archivo no contiene una imagen válida.'); setUploading(false); } };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function publish(event) {
    event.preventDefault();
    if (busy || posted || loading || loadError) return;
    setSaving(true); setError('');
    try {
      const saved = await saveAnalysis(draft);
      if (!alive.current) return;
      setCards(current => [saved, ...current]); setPosted(saved);
    } catch (reason) { if (alive.current) setError(reason.message || 'No se guardó la ficha. Inténtalo de nuevo.'); }
    finally { if (alive.current) setSaving(false); }
  }

  function createAnother() {
    setDraft(blank()); setPosted(null); setError('');
    requestAnimationFrame(() => titleInput.current?.focus());
  }

  function closeDetails(open) {
    if (open) return;
    const fromCreate = tab === 'create';
    setSelected(null);
    if (fromCreate) { setTab('library'); requestAnimationFrame(() => libraryTab.current?.focus()); }
  }

  const needle = normalizeSearch(query.trim());
  const visible = cards.filter(card => normalizeSearch(`${card.title} ${card.summary}`).includes(needle));

  return <LayoutGroup id={id}><Dialog.Root open onOpenChange={open => { if (!open && !busy && !selected) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="hal-overlay" />
      <Dialog.Content asChild onEscapeKeyDown={event => { if (selected) { event.preventDefault(); closeDetails(false); } else if (busy) event.preventDefault(); }} onPointerDownOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => { event.preventDefault(); requestAnimationFrame(() => (opener.current?.isConnected && opener.current !== document.body ? opener.current : document.getElementById('d5AnalysisLibraryTrigger'))?.focus()); }}>
        <motion.section id="d5AnalysisLibrary" className="hal-shell" initial={reduce ? false : { opacity: 0, y: 12, scale: .985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }} transition={transition}>
          <header className="hal-header">
            <div className="hal-brand"><span className="hal-mark"><AnalysisIcon /></span><div><span className="hal-eyebrow">HASHCOD / WORKSPACE</span>
              <Dialog.Title className="hal-title">Biblioteca de análisis</Dialog.Title></div></div>
            <Dialog.Close className="hal-icon-button" aria-label="Cerrar biblioteca" disabled={busy}><X size={19} /></Dialog.Close>
          </header>
          <Dialog.Description className="hal-intro">Un espacio para reunir ideas, darles contexto y convertirlas en fichas de análisis.</Dialog.Description>
          <Tabs.Root value={tab} onValueChange={value => { if (!busy) setTab(value); }} className="hal-tabs-root">
            <div className="hal-toolbar"><Tabs.List className="hal-fluid-tabs" aria-label="Herramientas de la biblioteca">
              {[{ value: 'library', label: 'Biblioteca', icon: <BookOpen size={20} /> }, { value: 'create', label: 'Crear', icon: <AnalysisCreateIcon /> }].map(item =>
                <Tabs.Trigger key={item.value} value={item.value} ref={item.value === 'library' ? libraryTab : undefined} className="hal-tab" disabled={busy}>
                  {tab === item.value && <motion.span className="hal-tab-pill" layoutId="analysis-active-pill" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 280, damping: 25, mass: .8 }} />}
                  <motion.span className="hal-tab-label" animate={{ filter: !reduce && tab === item.value ? ['blur(0px)', 'blur(4px)', 'blur(0px)'] : 'blur(0px)' }} transition={{ duration: reduce ? 0 : .3 }}>{item.icon}<span>{item.label}</span></motion.span>
                </Tabs.Trigger>)}
            </Tabs.List><span className="hal-count">{cards.length} {cards.length === 1 ? 'ficha' : 'fichas'}</span></div>
            {loadError && <p className="hal-error" role="alert">{loadError} <button type="button" onClick={load}>Reintentar</button></p>}
            <Tabs.Content value="library" className="hal-panel">
              <div className="hal-section-head"><div><span className="hal-eyebrow">TU COLECCIÓN</span><h3>Todo empieza con una idea.</h3></div>
                <label className="hal-search"><Search size={17} aria-hidden="true" /><input type="search" maxLength={120} aria-label="Buscar análisis" placeholder="Buscar análisis…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
              {loading ? <p className="hal-empty-message" role="status">Abriendo tu biblioteca…</p> : cards.length === 0 ?
                <div className="hal-empty"><div className="hal-empty-art" aria-hidden="true"><span /><span /><span><AnalysisIcon width={36} height={36} /></span></div>
                  <span className="hal-eyebrow">ESPACIO PARA LO QUE VIENE</span><h3>Tu primer análisis empieza aquí</h3><p>Añade un nombre, cuenta de qué trata y elige una imagen. Tu colección crecerá ficha a ficha.</p>
                  <button type="button" className="hal-button hal-button--dark" onClick={() => setTab('create')} disabled={!!loadError}><AnalysisCreateIcon width={18} height={18} />Crear primera ficha</button></div>
                : <><div className="hal-grid">{visible.map(card => <motion.button type="button" key={card.id} layoutId={reduce ? undefined : `card-${card.id}`} className="hal-card" transition={transition}
                    onClick={event => { detailOpener.current = event.currentTarget; setSelected(card); }} aria-label={`Abrir análisis: ${card.title}`} aria-haspopup="dialog">
                    <Cover image={card.image} title={card.title} layoutId={reduce ? undefined : `image-${card.id}`} />
                    <span className="hal-card-copy"><motion.strong layoutId={reduce ? undefined : `title-${card.id}`}>{card.title}</motion.strong><span>{card.summary}</span></span>
                    <ArrowUpRight size={17} className="hal-card-arrow" aria-hidden="true" />
                  </motion.button>)}</div>{visible.length === 0 && <p className="hal-empty-message" role="status">No hay fichas que coincidan con tu búsqueda.</p>}</>}
            </Tabs.Content>
            <Tabs.Content value="create" className="hal-panel">
              <div className="hal-section-head"><div><span className="hal-eyebrow">UNA NUEVA FICHA</span><h3>Dale forma a tu análisis.</h3><p>Presenta la idea. El desarrollo del análisis llegará después.</p></div><span className="hal-step">01 / FICHA</span></div>
              <form onSubmit={publish} className="hal-form">
                <fieldset disabled={busy || !!posted} className="hal-fields">
                  <div className="hal-form-main"><label htmlFor={`${id}-name`}>Nombre del análisis <span>*</span></label>
                    <input ref={titleInput} id={`${id}-name`} required maxLength={LIMITS.title} placeholder="¿Cómo se llama tu análisis?" value={draft.title} onChange={event => update('title', event.target.value)} />
                    <div className="hal-label-line"><label htmlFor={`${id}-summary`}>De qué trata <span>*</span></label><small>{draft.summary.length}/{LIMITS.summary}</small></div>
                    <textarea id={`${id}-summary`} rows={3} required maxLength={LIMITS.summary} placeholder="Una descripción breve para mostrar debajo del nombre…" value={draft.summary} onChange={event => update('summary', event.target.value)} />
                    <label htmlFor={`${id}-description`}>Descripción ampliada <small>Opcional</small></label>
                    <textarea id={`${id}-description`} rows={5} maxLength={LIMITS.description} placeholder="Añade contexto, objetivos o notas para quien abra la ficha." value={draft.description} onChange={event => update('description', event.target.value)} />
                  </div>
                  <div className="hal-form-aside"><label htmlFor={`${id}-image`}>Imagen de la ficha <small>Opcional</small></label>
                    <label className={`hal-image-upload${draft.image ? ' hal-image-upload--filled' : ''}`} htmlFor={`${id}-image`}>
                      {draft.image ? <img src={draft.image} alt="Vista previa de la imagen" /> : <><ImagePlus size={28} /><strong>{uploading ? 'Leyendo imagen…' : 'Cargar imagen'}</strong><span>PNG, JPG o WebP · hasta 2 MB</span></>}
                      <input id={`${id}-image`} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Cargar imagen de la ficha" onChange={uploadImage} />
                    </label>
                    {draft.image && <button type="button" className="hal-text-button" onClick={() => update('image', '')}>Quitar imagen</button>}
                    <div className="hal-preview"><span className="hal-eyebrow">ASÍ SE VERÁ TU FICHA</span><div className="hal-card hal-card--preview"><Cover image={draft.image} title={draft.title} /><span className="hal-card-copy"><strong>{draft.title.trim() || 'Nombre del análisis'}</strong><span>{draft.summary.trim() || 'Aquí aparecerá de qué trata.'}</span></span></div></div>
                  </div>
                </fieldset>
                {error && <p className="hal-error" role="alert">{error}</p>}
                {posted && <div className="hal-success" role="status"><Check size={18} /><span>Tu ficha ya está en la biblioteca.</span><button type="button" onClick={() => { detailOpener.current = null; setSelected(posted); }}>Ver ficha <ArrowUpRight size={14} /></button></div>}
                <div className="hal-form-footer"><span className="hal-form-hint">{posted ? <button type="button" className="hal-text-button" onClick={createAnother}>Crear otra ficha</button> : '* Campos obligatorios'}</span>
                  <div className="hal-publish-group"><span className="hal-publish-label"><AnalysisIcon width={16} height={16} />Ficha de análisis</span><PostButton busy={busy} disabled={loading || !!loadError} posted={!!posted} reduce={reduce} /></div></div>
              </form>
            </Tabs.Content>
          </Tabs.Root>
          <footer className="hal-footer"><span><i />Guardado en este navegador</span><span>Biblioteca / Análisis</span></footer>
        </motion.section>
      </Dialog.Content>
    </Dialog.Portal>
    <Dialog.Root open={!!selected} onOpenChange={closeDetails}>
      <AnimatePresence>{selected && <Dialog.Portal forceMount>
        <Dialog.Overlay asChild forceMount><motion.div className="hal-overlay hal-overlay--detail" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : .18 }} /></Dialog.Overlay>
        <Dialog.Content asChild forceMount onEscapeKeyDown={event => { event.preventDefault(); closeDetails(false); }}
          onCloseAutoFocus={event => { event.preventDefault(); requestAnimationFrame(() => (detailOpener.current?.isConnected ? detailOpener.current : libraryTab.current)?.focus()); }}>
          <motion.article className="hal-detail" layoutId={reduce ? undefined : `card-${selected.id}`} transition={transition} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Dialog.Close className="hal-icon-button hal-detail-close" aria-label="Cerrar ficha"><X size={19} /></Dialog.Close>
            <div className="hal-detail-scroll"><div className="hal-detail-cover"><Cover large image={selected.image} title={selected.title} layoutId={reduce ? undefined : `image-${selected.id}`} /></div>
              <span className="hal-eyebrow">FICHA DE ANÁLISIS</span><Dialog.Title asChild><motion.h2 layoutId={reduce ? undefined : `title-${selected.id}`}>{selected.title}</motion.h2></Dialog.Title>
              <Dialog.Description className="hal-detail-summary">{selected.summary}</Dialog.Description>
              {selected.description && <div className="hal-detail-description">{selected.description}</div>}
              <div className="hal-detail-date">Creada el {new Date(selected.createdAt).toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
            </div>
          </motion.article>
        </Dialog.Content>
      </Dialog.Portal>}</AnimatePresence>
    </Dialog.Root>
  </Dialog.Root></LayoutGroup>;
}
