// Bloques de Notion que se suman al editor: tabla simple, tabla de contenido, ruta de navegación, enlace a una página, archivo y
// audio. Todo se pinta con elementos de React a partir de datos tipados (celdas de texto plano, ids, data URL); nunca HTML.
// Tarjetas y estados (vacío, cargando, error) con el patrón de bloques multimedia de Beautiful UI y Watermelon UI, adaptado a hnt.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addCol, addRow, breadcrumbs, formatBytes, MAX_TABLE_COLS, MAX_TABLE_ROWS, removeCol, removeRow, setCell } from './blocks';
import {
  AudioIcon, BreadcrumbIcon, ColAddIcon, DownloadIcon, FileIcon, HeaderRowIcon, PageIcon, PageLinkIcon, RowAddIcon, SearchIcon, TocIcon, TrashIcon, UploadIcon,
} from './icons';
import { dataUrlBytes, dataUrlToBlob, ImageError, MAX_ATTACH_BYTES, readAttachment } from './media';
import type { Block, Summary } from './types';
import { Glyph } from './glyph';

type Patch = (id: string, patch: Partial<Block>) => void;

// ---------------------------------------------------------------- tabla simple

export function TableBlock({ block, readOnly, onPatch }: { block: Block; readOnly: boolean; onPatch: Patch }) {
  const rows = block.rows?.length ? block.rows : [['']];
  const cols = Math.max(1, ...rows.map(r => r.length));
  const [at, setAt] = useState<{ r: number; c: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const want = useRef<{ r: number; c: number } | null>(null);
  const set = (next: string[][]) => onPatch(block.id, { rows: next });
  // El foco se mueve en cuanto React pinta la tabla (antes de la siguiente tecla), no en el siguiente frame: así la primera letra
  // que se escribe después de Enter o de «Fila» nunca cae en la celda anterior.
  const focusCell = (r: number, c: number) => {
    const el = box.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${r}:${c}"]`);
    if (el) el.focus(); else want.current = { r, c };
  };
  useLayoutEffect(() => {
    const w = want.current;
    if (!w) return;
    want.current = null;
    box.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${w.r}:${w.c}"]`)?.focus();
  });

  return (
    <div className="hnt-dtable-wrap" ref={box}>
      <div className="hnt-dtable-scroll">
        <table className={`hnt-dtable ${block.header ? 'has-header' : ''}`}>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {Array.from({ length: cols }, (_, c) => {
                  const head = block.header && r === 0;
                  const value = row[c] ?? '';
                  const Cell = head ? 'th' : 'td';
                  return (
                    <Cell key={c} scope={head ? 'col' : undefined} className={at && at.r === r && at.c === c ? 'is-active' : ''}>
                      {readOnly ? <span className="hnt-dtable-text">{value}</span> : (
                        <textarea data-cell={`${r}:${c}`} rows={1} value={value} maxLength={2000} spellCheck
                          aria-label={`Fila ${r + 1}, columna ${c + 1}`}
                          onFocus={() => setAt({ r, c })}
                          onChange={e => set(setCell(rows, r, c, e.target.value))}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                              // Enter baja a la celda de abajo (y crea una fila al final); Mayús+Enter es un salto de línea.
                              e.preventDefault();
                              if (r === rows.length - 1) { if (rows.length >= MAX_TABLE_ROWS) return; set(addRow(rows, r)); }
                              focusCell(r + 1, c);
                            }
                          }} />
                      )}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly ? (
        <div className="hnt-dtable-tools" role="toolbar" aria-label="Tabla">
          <button type="button" className="hnt-chip" disabled={rows.length >= MAX_TABLE_ROWS} onClick={() => { set(addRow(rows, at?.r ?? rows.length - 1)); focusCell((at?.r ?? rows.length - 1) + 1, at?.c ?? 0); }}>
            <RowAddIcon /> <span>Fila</span>
          </button>
          <button type="button" className="hnt-chip" disabled={cols >= MAX_TABLE_COLS} onClick={() => { set(addCol(rows, at?.c ?? cols - 1)); focusCell(at?.r ?? 0, (at?.c ?? cols - 1) + 1); }}>
            <ColAddIcon /> <span>Columna</span>
          </button>
          <button type="button" className="hnt-chip" aria-pressed={!!block.header} onClick={() => onPatch(block.id, { header: !block.header })}>
            <HeaderRowIcon /> <span>Encabezado</span>
          </button>
          {at ? (
            <>
              <button type="button" className="hnt-chip is-danger" disabled={rows.length <= 1} onClick={() => { set(removeRow(rows, at.r)); setAt(null); }}>
                <TrashIcon /> <span>Quitar fila {at.r + 1}</span>
              </button>
              <button type="button" className="hnt-chip is-danger" disabled={cols <= 1} onClick={() => { set(removeCol(rows, at.c)); setAt(null); }}>
                <TrashIcon /> <span>Quitar columna {at.c + 1}</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- tabla de contenido

export function TocBlock({ entries, onJump }: { entries: ReadonlyArray<{ id: string; level: 1 | 2 | 3; text: string }>; onJump: (id: string) => void }) {
  if (!entries.length) {
    return <div className="hnt-toc is-empty"><TocIcon /> <span>Agrega títulos a esta página y aparecerán aquí.</span></div>;
  }
  return (
    <nav className="hnt-toc" aria-label="Tabla de contenido">
      <ul>
        {entries.map(e => (
          <li key={e.id} className={`is-l${e.level}`}>
            <button type="button" onClick={() => onJump(e.id)}>{e.text || 'Título sin texto'}</button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---------------------------------------------------------------- ruta de navegación

export function BreadcrumbBlock({ pageId, pages, onOpen }: { pageId: string; pages: readonly Summary[]; onOpen: (id: string) => void }) {
  const chain = breadcrumbs(pages, pageId);
  if (!chain.length) return <div className="hnt-crumbblock is-empty"><BreadcrumbIcon /> <span>Guarda la página para ver su ruta.</span></div>;
  return (
    <nav className="hnt-crumbblock" aria-label="Ruta de la página">
      {chain.map((p, i) => (
        <span key={p.id} className="hnt-crumbblock-item">
          {i ? <span className="hnt-crumbblock-sep" aria-hidden="true">/</span> : null}
          {i === chain.length - 1 ? <span aria-current="page"><span aria-hidden="true"><Glyph icon={p.icon} /></span> {p.title || 'Sin título'}</span>
            : <button type="button" onClick={() => onOpen(p.id)}><span aria-hidden="true"><Glyph icon={p.icon} /></span> {p.title || 'Sin título'}</button>}
        </span>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- enlace a una página

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function LinkToPageBlock({ block, pageId, pages, readOnly, onPatch, onOpen }: {
  block: Block; pageId: string; pages: readonly Summary[]; readOnly: boolean; onPatch: Patch; onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const target = pages.find(p => p.id === block.page);
  const options = useMemo(() => {
    const f = fold(q.trim());
    return pages.filter(p => !p.trashed && p.id !== pageId && (!f || fold(p.title || 'sin titulo').includes(f))).slice(0, 8);
  }, [pages, pageId, q]);

  if (block.page && target && !target.trashed) {
    return (
      <button type="button" className="hnt-pagelink is-link" onClick={() => onOpen(target.id)}>
        <span className="hnt-pagelink-icon" aria-hidden="true"><Glyph icon={target.icon} fallback={<PageIcon />} /></span>
        <span className="hnt-pagelink-title">{target.title || 'Sin título'}</span>
        <PageLinkIcon className="hnt-pagelink-arrow" />
      </button>
    );
  }
  if (block.page) return <div className="hnt-pagelink is-missing"><PageLinkIcon /> <span>La página enlazada está en la papelera o se eliminó.</span></div>;
  if (readOnly) return <div className="hnt-pagelink is-missing"><PageLinkIcon /> <span>Enlace sin página</span></div>;
  return (
    <div className="hnt-linkpick" role="group" aria-label="Elige la página a enlazar">
      <label className="hnt-linkpick-search">
        <SearchIcon />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Busca una página para enlazar…" aria-label="Buscar página" />
      </label>
      {options.length ? (
        <ul>
          {options.map(p => (
            <li key={p.id}>
              <button type="button" onClick={() => onPatch(block.id, { page: p.id })}>
                <span className="hnt-linkpick-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span>
                <span className="hnt-linkpick-title">{p.title || 'Sin título'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="hnt-linkpick-empty">{q ? 'Ninguna página tiene ese título.' : 'Todavía no hay otras páginas.'}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- archivo y audio

function useUpload(block: Block, kind: 'file' | 'audio', onPatch: Patch) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const url = await readAttachment(file, kind);
      onPatch(block.id, { url, title: file.name.slice(0, 300) });
    } catch (e) {
      setError(e instanceof ImageError ? e.message : 'No se pudo leer el archivo.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, take };
}

function UploadBox({ kind, busy, error, onFile }: { kind: 'file' | 'audio'; busy: boolean; error: string; onFile: (f: File | undefined) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const Icon = kind === 'audio' ? AudioIcon : FileIcon;
  return (
    <div className={`hnt-media-empty ${over ? 'is-over' : ''}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}>
      <button type="button" className="hnt-media-pick" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Icon /> : <UploadIcon />} <span>{busy ? 'Preparando…' : kind === 'audio' ? 'Subir audio' : 'Subir archivo'}</span>
      </button>
      <span className="hnt-media-hint">o suéltalo aquí. Hasta {formatBytes(MAX_ATTACH_BYTES)}; se guarda cifrado dentro de la nota.</span>
      <input ref={input} type="file" accept={kind === 'audio' ? 'audio/*' : undefined} hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function FileBlock({ block, readOnly, onPatch }: { block: Block; readOnly: boolean; onPatch: Patch }) {
  const up = useUpload(block, 'file', onPatch);
  if (!block.url) {
    if (readOnly) return <div className="hnt-media-empty is-static"><FileIcon /> <span>Archivo sin subir</span></div>;
    return <UploadBox kind="file" {...up} onFile={f => void up.take(f)} />;
  }
  const name = block.title || 'archivo';
  const isData = block.url.startsWith('data:');
  const download = () => {
    // Siempre como binario: el navegador lo guarda y nunca lo abre ni lo interpreta dentro de la plataforma.
    const blob = dataUrlToBlob(block.url ?? '', 'application/octet-stream');
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 4000);
  };
  return (
    <div className="hnt-file">
      <span className="hnt-file-icon" aria-hidden="true"><FileIcon /></span>
      <span className="hnt-file-text">
        <strong title={name}>{name}</strong>
        <small>{isData ? `${formatBytes(dataUrlBytes(block.url))} · cifrado en la nota` : block.url}</small>
      </span>
      {isData ? <button type="button" className="hnt-btn" onClick={download}><DownloadIcon /> <span>Descargar</span></button>
        : <a className="hnt-btn" href={block.url} target="_blank" rel="noopener noreferrer"><DownloadIcon /> <span>Abrir</span></a>}
    </div>
  );
}

export function AudioBlock({ block, readOnly, onPatch }: { block: Block; readOnly: boolean; onPatch: Patch }) {
  const up = useUpload(block, 'audio', onPatch);
  const [src, setSrc] = useState('');
  useEffect(() => {
    // El CSP permite media-src 'self' blob:, así que el audio se reproduce desde un blob y no desde el data URL.
    const blob = block.url ? dataUrlToBlob(block.url) : null;
    if (!blob) { setSrc(''); return; }
    const href = URL.createObjectURL(blob);
    setSrc(href);
    return () => URL.revokeObjectURL(href);
  }, [block.url]);
  if (!block.url) {
    if (readOnly) return <div className="hnt-media-empty is-static"><AudioIcon /> <span>Audio sin subir</span></div>;
    return <UploadBox kind="audio" {...up} onFile={f => void up.take(f)} />;
  }
  return (
    <figure className="hnt-audio">
      <figcaption>
        <AudioIcon /> <strong title={block.title}>{block.title || 'Audio'}</strong>
        <small>{formatBytes(dataUrlBytes(block.url))}</small>
      </figcaption>
      {src ? <audio controls preload="metadata" src={src} aria-label={block.title || 'Audio'} /> : <p className="hnt-inline-error" role="alert">No se pudo leer el audio.</p>}
    </figure>
  );
}
