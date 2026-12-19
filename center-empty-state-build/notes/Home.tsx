// Inicio de Notas: galería de páginas (tarjetas con portada, icono, título, vista previa) o lista, con orden, más la tarjeta
// fijada de Códigos y la sección «Cómo se guardan tus notas». Tarjetas al estilo de la vista Galería de Notion; estados de carga
// con esqueletos (Bklit UI) y un estado vacío con una acción clara.
import { useMemo, useState } from 'react';
import { coverClass, defaultCover, relTime } from './blocks';
import { GalleryIcon, KeyIcon, ListIcon, LockIcon, PageIcon, PlusIcon, StarIcon, UploadIcon } from './icons';
import { Skeleton } from './motion';
import { Strategies } from './Strategies';
import type { Summary, ToolStatus } from './types';
import { sortPages, type SortKey } from './workspace';
import { Glyph } from './glyph';

const SORT_LABEL: Record<SortKey, string> = { updated: 'Editadas hace poco', created: 'Creadas hace poco', title: 'Por título' };

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try { const v = localStorage.getItem(key) as T | null; return v && allowed.includes(v) ? v : fallback; } catch { return fallback; }
}
function writePref(key: string, v: string): void { try { localStorage.setItem(key, v); } catch { /* sin almacenamiento: no pasa nada */ } }

export function Home({ pages, loading, tools, onOpen, onNew, onImport }: {
  pages: readonly Summary[] | null; loading: boolean; tools: ToolStatus | null;
  onOpen: (id: string) => void; onNew: () => void; onImport: () => void;
}) {
  const [layout, setLayout] = useState<'gallery' | 'list'>(() => readPref('hashcod:notes:layout', ['gallery', 'list'] as const, 'gallery'));
  const [sort, setSort] = useState<SortKey>(() => readPref('hashcod:notes:sort', ['updated', 'created', 'title'] as const, 'updated'));
  const codes = pages?.find(p => p.kind === 'codes');
  const list = useMemo(() => sortPages((pages ?? []).filter(p => p.kind !== 'codes'), sort), [pages, sort]);
  const hour = new Date().getHours();
  const hello = hour < 6 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : hour < 20 ? 'Buenas tardes' : 'Buenas noches';

  return (
    <div className="hnt-home">
      <header className="hnt-home-head">
        <p className="hnt-home-eyebrow"><LockIcon /> Privado · cifrado con una llave propia de tu cuenta</p>
        <h1>{hello}</h1>
        <p className="hnt-home-sub">Tus notas, como en Notion, y cada código de Hashcod Send guardado solo.</p>
        <div className="hnt-home-actions">
          <button type="button" className="hnt-btn hnt-btn--primary" onClick={onNew}><PlusIcon /> Nueva página</button>
          <button type="button" className="hnt-btn" onClick={onImport}><UploadIcon /> Importar Markdown</button>
        </div>
      </header>

      {codes ? (
        <button type="button" className="hnt-codes-card" onClick={() => onOpen(codes.id)}>
          <span className="hnt-codes-card-icon" aria-hidden="true"><KeyIcon /></span>
          <span className="hnt-codes-card-text">
            <strong>Códigos</strong>
            <small>{codes.codes ? `${codes.codes} código${codes.codes === 1 ? '' : 's'} de Hashcod Send · ${relTime(codes.updated)}` : 'Aquí llegan solos los códigos de tus subidas'}</small>
          </span>
          <span className="hnt-badge is-ok">Fijada</span>
        </button>
      ) : null}

      <div className="hnt-home-bar">
        <h2>Páginas</h2>
        <div className="hnt-home-tools">
          <label className="hnt-select">
            <span className="hnt-sr">Ordenar</span>
            <select value={sort} onChange={e => { const v = e.target.value as SortKey; setSort(v); writePref('hashcod:notes:sort', v); }}>
              {(Object.keys(SORT_LABEL) as SortKey[]).map(k => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </select>
          </label>
          <div className="hnt-seg" role="group" aria-label="Vista">
            <button type="button" aria-pressed={layout === 'gallery'} aria-label="Galería" title="Galería" onClick={() => { setLayout('gallery'); writePref('hashcod:notes:layout', 'gallery'); }}><GalleryIcon /></button>
            <button type="button" aria-pressed={layout === 'list'} aria-label="Lista" title="Lista" onClick={() => { setLayout('list'); writePref('hashcod:notes:layout', 'list'); }}><ListIcon /></button>
          </div>
        </div>
      </div>

      {loading || !pages ? (
        <div className="hnt-gallery" aria-busy="true" aria-label="Cargando páginas">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="hnt-card is-skeleton"><div className="hnt-card-cover" /><Skeleton lines={3} /></div>)}
        </div>
      ) : list.length === 0 ? (
        <div className="hnt-empty hnt-empty--big">
          <span className="hnt-empty-icon" aria-hidden="true"><PageIcon /></span>
          <strong>Tu primera página te espera</strong>
          <p>Escribe «/» dentro de una página para agregar títulos, listas, tareas, código, imágenes o vídeos.</p>
          <button type="button" className="hnt-btn hnt-btn--primary" onClick={onNew}><PlusIcon /> Crear página</button>
        </div>
      ) : layout === 'gallery' ? (
        <ul className="hnt-gallery">
          {list.map(p => (
            <li key={p.id}>
              <button type="button" className="hnt-card" onClick={() => onOpen(p.id)}>
                <span className={`hnt-card-cover ${coverClass(p.cover || defaultCover(p.id))}`} aria-hidden="true" />
                <span className="hnt-card-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span>
                <span className="hnt-card-body">
                  <strong>{p.title || 'Sin título'}{p.favorite ? <StarIcon filled className="hnt-card-star" /> : null}</strong>
                  <span className="hnt-card-preview">{p.preview || 'Página vacía'}</span>
                  <small>Editada {relTime(p.updated)} · {p.blocks} bloque{p.blocks === 1 ? '' : 's'}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="hnt-rows">
          {list.map(p => (
            <li key={p.id}>
              <button type="button" onClick={() => onOpen(p.id)}>
                <span className="hnt-rows-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span>
                <span className="hnt-rows-title">{p.title || 'Sin título'}</span>
                <span className="hnt-rows-preview">{p.preview}</span>
                <span className="hnt-rows-when">{relTime(p.updated)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Strategies auditAvailable={!!tools?.audit} />
    </div>
  );
}
