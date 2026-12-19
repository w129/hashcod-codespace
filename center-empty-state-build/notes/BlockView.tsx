// Vista de cada tipo de bloque. El texto con formato se pinta con renderInto (nodos creados a mano, nunca innerHTML) y se lee
// con fromDom; la ecuación usa katex.render, que también construye nodos (MathML) sin pasar por HTML.
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Highlight, type PrismTheme } from 'prism-react-renderer';
import katex from 'katex';
import { MarkdownPrism } from '../markdown-highlight-prism.js';
import { CODE_LANGS } from './commands';
import { selectionOffsets, setSelection } from './dom';
import { CheckIcon, CopyIcon, ImageIcon, LinkIcon, PageIcon, PlayIcon, TrashIcon, UploadIcon } from './icons';
import { compressImage, ImageError } from './media';
import { equal, fromDom, length, renderInto, safeUrl, type Span } from './rich';
import { parseVideo } from './blocks';
import { notesApi } from './api';
import type { Block, Summary } from './types';
import { Glyph } from './glyph';

export type Patch = (id: string, patch: Partial<Block>) => void;

// ---------------------------------------------------------------- texto editable

export interface EditableEvents {
  onRich: (id: string, rich: Span[], el: HTMLElement) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>, b: Block, el: HTMLDivElement) => void;
  onEnter: (b: Block, el: HTMLDivElement, lineBreak: boolean) => void;
  onPaste: (e: React.ClipboardEvent<HTMLDivElement>, b: Block, el: HTMLDivElement) => void;
  onDropFiles: (b: Block, files: FileList) => void;
}

export const Editable = memo(function Editable({ block, placeholder, label, readOnly, className = '', events }: {
  block: Block; placeholder: string; label: string; readOnly: boolean; className?: string; events: EditableEvents;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<Span[] | null>(null);
  const ev = useRef(events);
  ev.current = events;
  const blockRef = useRef(block);
  blockRef.current = block;

  // Pinta los datos solo si cambiaron por fuera (formato, unir bloques, versión restaurada). Mientras se escribe, el DOM ya
  // tiene lo que hay en los datos y no se toca, para no mover el cursor.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const want = block.rich ?? [];
    if (shown.current !== null && equal(shown.current, want)) return;
    const keep = document.activeElement === el ? selectionOffsets(el) : null;
    renderInto(el, want);
    shown.current = want;
    if (keep) setSelection(el, keep[0], keep[1]);
  }, [block.rich]);

  // Intro en teclados del móvil (que no mandan keydown útil) y formato desde menús del sistema: todo pasa por los datos.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = (e: InputEvent) => {
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
        e.preventDefault();
        ev.current.onEnter(blockRef.current, el, e.inputType === 'insertLineBreak');
      } else if (e.inputType.startsWith('format')) {
        e.preventDefault();
      }
    };
    el.addEventListener('beforeinput', before);
    return () => el.removeEventListener('beforeinput', before);
  }, []);

  const empty = length(block.rich) === 0;
  return (
    <div
      ref={ref}
      className={`hnt-editable ${className} ${empty ? 'is-empty' : ''}`}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      data-block-id={block.id}
      data-placeholder={placeholder}
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      aria-readonly={readOnly || undefined}
      spellCheck
      onInput={e => {
        const r = fromDom(e.currentTarget);
        shown.current = r;
        ev.current.onRich(block.id, r, e.currentTarget);
      }}
      onKeyDown={e => ev.current.onKeyDown(e, blockRef.current, e.currentTarget)}
      onPaste={e => ev.current.onPaste(e, blockRef.current, e.currentTarget)}
      onDrop={e => {
        if (e.dataTransfer.types.includes('application/x-hnt-block')) return;
        e.preventDefault(); // nunca se suelta HTML de otra página dentro del bloque
        if (e.dataTransfer.files.length) ev.current.onDropFiles(blockRef.current, e.dataTransfer.files);
      }}
    />
  );
});

// ---------------------------------------------------------------- código

const codeTheme: PrismTheme = {
  plain: { color: 'var(--hnt-code-fg)', backgroundColor: 'transparent' },
  styles: [
    { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: 'var(--hnt-tok-comment)', fontStyle: 'italic' } },
    { types: ['keyword', 'atrule', 'tag', 'deleted', 'important'], style: { color: 'var(--hnt-tok-keyword)' } },
    { types: ['string', 'char', 'attr-value', 'inserted', 'url'], style: { color: 'var(--hnt-tok-string)' } },
    { types: ['function', 'class-name', 'selector'], style: { color: 'var(--hnt-tok-function)' } },
    { types: ['number', 'boolean', 'constant', 'property', 'attr-name', 'variable'], style: { color: 'var(--hnt-tok-number)' } },
    { types: ['operator', 'punctuation'], style: { color: 'var(--hnt-tok-punct)' } },
  ],
};

export function CodeBlock({ block, readOnly, onPatch, onExitUp, onRemoveEmpty }: {
  block: Block; readOnly: boolean; onPatch: Patch; onExitUp: () => void; onRemoveEmpty: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const text = block.text ?? '';
  const lang = CODE_LANGS.find(l => l.id === (block.lang ?? '')) ?? CODE_LANGS[0];
  const prism = MarkdownPrism.languages[lang.prism] ? lang.prism : 'plain';
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1600); return () => clearTimeout(t); }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* sin permiso: no se marca como copiado */ }
  };
  return (
    <div className="hnt-code">
      <div className="hnt-code-bar">
        <select aria-label="Lenguaje del código" value={lang.id} disabled={readOnly} onChange={e => onPatch(block.id, { lang: e.target.value })}>
          {CODE_LANGS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <button type="button" className="hnt-ghost-btn" onClick={copy} aria-live="polite">
          {copied ? <><CheckIcon /> Copiado</> : <><CopyIcon /> Copiar</>}
        </button>
      </div>
      <div className="hnt-code-area">
        <Highlight prism={MarkdownPrism} code={text + '\n'} language={prism} theme={codeTheme}>
          {({ tokens, getLineProps, getTokenProps }) => (
            <pre className="hnt-code-pre" aria-hidden="true">
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })}>
                  {line.map((token, k) => <span key={k} {...getTokenProps({ token })} />)}
                </div>
              ))}
            </pre>
          )}
        </Highlight>
        <textarea
          className="hnt-code-input"
          data-block-id={block.id}
          value={text}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={`Código ${lang.label}`}
          onChange={e => onPatch(block.id, { text: e.target.value })}
          onKeyDown={e => {
            const ta = e.currentTarget;
            if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              const { selectionStart: s, selectionEnd: en } = ta;
              const next = text.slice(0, s) + '  ' + text.slice(en);
              onPatch(block.id, { text: next });
              requestAnimationFrame(() => ta.setSelectionRange(s + 2, s + 2));
            } else if (e.key === 'Backspace' && text === '') {
              e.preventDefault();
              onRemoveEmpty();
            } else if (e.key === 'ArrowUp' && ta.selectionStart === 0) {
              e.preventDefault();
              onExitUp();
            } else if (e.key === 'Escape') {
              ta.blur();
            }
          }}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- ecuación

export function EquationBlock({ block, readOnly, onPatch }: { block: Block; readOnly: boolean; onPatch: Patch }) {
  const tex = block.text ?? '';
  const [editing, setEditing] = useState(!tex && !readOnly);
  const out = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    if (!out.current) return;
    try {
      katex.render(tex || '\\text{Ecuación vacía}', out.current, { output: 'mathml', displayMode: true, throwOnError: true, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 500 });
      setError('');
    } catch (e) {
      out.current.replaceChildren(document.createTextNode(tex));
      setError(e instanceof Error ? e.message.replace(/^KaTeX parse error: /, '') : 'Fórmula no válida');
    }
  }, [tex]);
  return (
    <div className={`hnt-eq ${editing ? 'is-editing' : ''}`}>
      <div ref={out} className="hnt-eq-view" role={readOnly ? undefined : 'button'} tabIndex={readOnly ? -1 : 0}
        aria-label={readOnly ? undefined : 'Editar ecuación'}
        onClick={() => !readOnly && setEditing(true)}
        onKeyDown={e => { if (!readOnly && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setEditing(true); } }} />
      {error ? <p className="hnt-eq-error" role="status">No se pudo leer la fórmula: {error}</p> : null}
      {editing ? (
        <div className="hnt-eq-edit">
          <textarea data-block-id={block.id} autoFocus value={tex} spellCheck={false} placeholder="E = mc^2" aria-label="Fórmula en TeX"
            onChange={e => onPatch(block.id, { text: e.target.value })}
            onKeyDown={e => { if ((e.key === 'Enter' && (e.metaKey || e.ctrlKey)) || e.key === 'Escape') { e.preventDefault(); setEditing(false); } }} />
          <button type="button" className="hnt-btn hnt-btn--primary" onClick={() => setEditing(false)}>Listo</button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- imagen

export function ImageBlock({ block, readOnly, onPatch, onRemove }: { block: Block; readOnly: boolean; onPatch: Patch; onRemove: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      onPatch(block.id, { url: await compressImage(file) });
    } catch (e) {
      setError(e instanceof ImageError ? e.message : 'No se pudo preparar la imagen.');
    } finally {
      setBusy(false);
    }
  };
  if (!block.url) {
    if (readOnly) return <div className="hnt-media-empty is-static"><ImageIcon /> Imagen sin subir</div>;
    return (
      <div className={`hnt-media-empty ${over ? 'is-over' : ''}`}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
        <button type="button" className="hnt-media-pick" disabled={busy} onClick={() => input.current?.click()}>
          <UploadIcon /> {busy ? 'Comprimiendo…' : 'Subir imagen'}
        </button>
        <span className="hnt-media-hint">o suéltala aquí. PNG, JPG, WebP o GIF; se comprime y se cifra con la nota.</span>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => void take(e.target.files?.[0])} />
        {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
      </div>
    );
  }
  return (
    <figure className="hnt-image">
      <div className="hnt-image-frame">
        <img src={block.url} alt={block.caption || 'Imagen de la nota'} loading="lazy" decoding="async" />
        {!readOnly ? (
          <div className="hnt-media-tools">
            <button type="button" onClick={() => input.current?.click()} aria-label="Cambiar imagen" title="Cambiar"><UploadIcon /></button>
            <button type="button" onClick={onRemove} aria-label="Quitar imagen" title="Quitar"><TrashIcon /></button>
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => void take(e.target.files?.[0])} />
          </div>
        ) : null}
      </div>
      {readOnly ? (block.caption ? <figcaption>{block.caption}</figcaption> : null) : (
        <input className="hnt-caption" value={block.caption ?? ''} maxLength={500} placeholder="Escribe un pie de foto…" aria-label="Pie de foto"
          onChange={e => onPatch(block.id, { caption: e.target.value })} />
      )}
      {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
    </figure>
  );
}

// ---------------------------------------------------------------- enlace (marcador y vídeo)

function UrlForm({ placeholder, action, onSubmit, autoFocus }: { placeholder: string; action: string; onSubmit: (url: string) => Promise<string | null> | string | null; autoFocus?: boolean }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="hnt-urlform" onSubmit={async e => {
      e.preventDefault();
      setBusy(true);
      const err = await onSubmit(value.trim());
      setBusy(false);
      setError(err ?? '');
    }}>
      <LinkIcon />
      <input type="url" inputMode="url" value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus}
        onChange={e => setValue(e.target.value)} />
      <button type="submit" className="hnt-btn hnt-btn--primary" disabled={!value.trim() || busy}>{busy ? 'Buscando…' : action}</button>
      {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
    </form>
  );
}

const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

export function BookmarkBlock({ block, readOnly, onPatch }: { block: Block; readOnly: boolean; onPatch: Patch }) {
  if (!block.url) {
    if (readOnly) return null;
    return <UrlForm placeholder="Pega un enlace https://…" action="Crear marcador" autoFocus onSubmit={url => {
      if (!safeUrl(url)) return 'Solo enlaces https:// completos.';
      onPatch(block.id, { url, title: hostOf(url) });
      return null;
    }} />;
  }
  return (
    <a className="hnt-bookmark" href={block.url} target="_blank" rel="noopener noreferrer">
      <span className="hnt-bookmark-text">
        <strong>{block.title || hostOf(block.url)}</strong>
        <span>{block.url}</span>
      </span>
      <span className="hnt-bookmark-icon" aria-hidden="true"><LinkIcon /></span>
    </a>
  );
}

export function VideoBlock({ block, readOnly, videoTool, onPatch }: { block: Block; readOnly: boolean; videoTool: boolean; onPatch: Patch }) {
  const [playing, setPlaying] = useState(false);
  const ref = useMemo(() => (block.url ? parseVideo(block.url) : null), [block.url]);
  if (!ref) {
    if (readOnly) return null;
    return <UrlForm placeholder="Pega un enlace de YouTube o Vimeo" action="Insertar vídeo" autoFocus onSubmit={async url => {
      const v = parseVideo(url);
      if (!v) return 'Solo enlaces https de YouTube o Vimeo.';
      const fallback = v.provider === 'youtube' ? 'Vídeo de YouTube' : 'Vídeo de Vimeo';
      onPatch(block.id, { url: v.url, title: fallback, caption: '' });
      if (videoTool) {
        try {
          const { video } = await notesApi.video(v.url);
          if (video?.title) onPatch(block.id, { url: v.url, title: video.title.slice(0, 300), caption: (video.channel ?? '').slice(0, 500) });
        } catch { /* sin datos: queda el título genérico y el reproductor funciona igual */ }
      }
      return null;
    }} />;
  }
  if (playing) {
    return (
      <div className="hnt-video">
        <iframe src={`${ref.embed}?autoplay=1`} title={block.title || 'Vídeo'} loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
      </div>
    );
  }
  return (
    <button type="button" className="hnt-video hnt-video-poster" onClick={() => setPlaying(true)} aria-label={`Reproducir: ${block.title || 'vídeo'}`}
      style={ref.thumb ? { backgroundImage: `url("${ref.thumb}")` } : undefined}>
      <span className="hnt-video-play" aria-hidden="true"><PlayIcon /></span>
      <span className="hnt-video-meta">
        <strong>{block.title || 'Vídeo'}</strong>
        <small>{block.caption ? `${block.caption} · ` : ''}Se carga desde {ref.provider === 'youtube' ? 'youtube-nocookie.com' : 'player.vimeo.com'} al pulsar</small>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- subpágina

export function PageLinkBlock({ block, pages, onOpen }: { block: Block; pages: readonly Summary[]; onOpen: (id: string) => void }) {
  const page = pages.find(p => p.id === block.page);
  if (!page || page.trashed) {
    return <div className="hnt-pagelink is-missing"><PageIcon /> {block.page ? 'Página en la papelera o eliminada' : 'Creando página…'}</div>;
  }
  return (
    <button type="button" className="hnt-pagelink" onClick={() => onOpen(page.id)}>
      <span className="hnt-pagelink-icon" aria-hidden="true"><Glyph icon={page.icon} fallback={<PageIcon />} /></span>
      <span className="hnt-pagelink-title">{page.title || 'Sin título'}</span>
    </button>
  );
}
