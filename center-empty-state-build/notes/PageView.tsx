// Una página: portada, icono, título y el editor de bloques (y, en «Códigos», la tabla de códigos encima). Medidas de Notion:
// columna de 708 px (o ancho completo), título de 40 px, márgenes laterales que se reducen en el móvil.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { block, COVERS, coverClass } from './blocks';
import { Codes } from './Codes';
import { Editor } from './Editor';
import { ImageIcon, LockIcon, SmileIcon, StarIcon, UnlockIcon } from './icons';
import { anchorOf, Popover, type Anchor } from './Popover';
import { Glyph } from './glyph';
import { IconPicker } from './IconPicker';
import type { Page, Summary } from './types';

const COVER_LABEL: Record<string, string> = {
  'gradient:aurora': 'Aurora', 'gradient:ocean': 'Océano', 'gradient:dusk': 'Atardecer', 'gradient:forest': 'Bosque', 'gradient:sand': 'Arena',
  'gradient:ink': 'Tinta', 'pattern:dots': 'Puntos', 'pattern:grid': 'Cuadrícula', 'pattern:lines': 'Líneas', 'color:blue': 'Azul', 'color:green': 'Verde', 'color:gray': 'Gris',
};

export function PageView({ page, pages, videoTool, container, onChange, onOpenPage, onCreateSubpage, onRemoveCode, onNotice }: {
  page: Page; pages: readonly Summary[]; videoTool: boolean; container: HTMLElement | null;
  onChange: (p: Page) => void; onOpenPage: (id: string) => void; onCreateSubpage: () => Promise<string | null>;
  onRemoveCode: (code: string) => Promise<void>; onNotice: (t: string) => void;
}) {
  const [pick, setPick] = useState<{ what: 'icon' | 'cover'; anchor: Anchor } | null>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const isCodes = page.kind === 'codes';
  const locked = !!page.locked && !isCodes;

  // El título crece con el texto (textarea de una línea que se estira).
  useLayoutEffect(() => {
    const t = title.current;
    if (!t) return;
    t.style.height = '0px';
    t.style.height = `${t.scrollHeight}px`;
  }, [page.title, page.fullWidth]);
  // Página nueva: el cursor empieza en el título.
  useEffect(() => { if (!page.title && page.blocks.length <= 1 && !isCodes) title.current?.focus(); }, [page.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (p: Partial<Page>) => onChange({ ...page, ...p });
  // Enter en el título: al primer bloque si se puede escribir en él; si no (imagen, separador…), un párrafo nuevo arriba.
  // Se busca el elemento y no el campo «rich»: el servidor omite «rich» cuando está vacío.
  const blockEl = (id: string) => container?.querySelector<HTMLElement>(`.hnt-page [data-block-id="${CSS.escape(id)}"]`) ?? null;
  const focusFirstBlock = () => {
    const first = page.blocks[0];
    const el = first ? blockEl(first.id) : null;
    if (el) { el.focus(); return; }
    const nb = block('text');
    set({ blocks: [nb, ...page.blocks] });
    requestAnimationFrame(() => blockEl(nb.id)?.focus());
  };

  return (
    <article className={`hnt-page ${page.fullWidth ? 'is-wide' : ''} ${page.font ? `is-font-${page.font}` : ''} ${page.small ? 'is-small' : ''} ${locked ? 'is-locked' : ''}`}
      aria-label={page.title || 'Sin título'}>
      {page.cover ? (
        <div className={`hnt-cover ${coverClass(page.cover)}`}>
          {!isCodes && !locked ? (
            <div className="hnt-cover-tools">
              <button type="button" onClick={e => { const a = anchorOf(e.currentTarget); if (a) setPick({ what: 'cover', anchor: a }); }}>Cambiar portada</button>
              <button type="button" onClick={() => set({ cover: '' })}>Quitar</button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={`hnt-page-inner ${page.cover ? 'has-cover' : ''}`}>
        {page.icon ? (
          <button type="button" className="hnt-page-icon" aria-label="Cambiar icono" disabled={isCodes || locked}
            onClick={e => { const a = anchorOf(e.currentTarget); if (a) setPick({ what: 'icon', anchor: a }); }}><Glyph icon={page.icon} /></button>
        ) : null}
        {locked ? (
          <div className="hnt-locked" role="status">
            <LockIcon /> <span>Página bloqueada: se puede leer, pero no editar.</span>
            <button type="button" className="hnt-btn" onClick={() => set({ locked: false })}><UnlockIcon /> <span>Desbloquear</span></button>
          </div>
        ) : null}
        {!isCodes && !locked ? (
          <div className="hnt-page-add">
            {!page.icon ? <button type="button" onClick={e => { const a = anchorOf(e.currentTarget); if (a) setPick({ what: 'icon', anchor: a }); }}><SmileIcon /> <span>Añadir icono</span></button> : null}
            {!page.cover ? <button type="button" onClick={e => { const a = anchorOf(e.currentTarget); if (a) setPick({ what: 'cover', anchor: a }); }}><ImageIcon /> <span>Añadir portada</span></button> : null}
            <button type="button" aria-pressed={!!page.favorite} onClick={() => set({ favorite: !page.favorite })}><StarIcon filled={!!page.favorite} /> <span>{page.favorite ? 'En favoritos' : 'Añadir a favoritos'}</span></button>
          </div>
        ) : null}
        <textarea
          ref={title}
          className="hnt-title"
          rows={1}
          value={page.title}
          placeholder="Sin título"
          aria-label="Título de la página"
          maxLength={300}
          readOnly={isCodes || locked}
          onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={e => { if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === e.currentTarget.value.length)) { e.preventDefault(); focusFirstBlock(); } }}
        />
        {isCodes ? <Codes codes={page.codes ?? []} onRemove={onRemoveCode} /> : null}
        <Editor blocks={page.blocks} onChange={blocks => set({ blocks })} pageId={page.id} readOnly={locked} pages={pages} onOpenPage={onOpenPage} onCreateSubpage={onCreateSubpage}
          videoTool={videoTool} container={container} onNotice={onNotice} />
      </div>
      {pick ? (
        <Popover anchor={pick.anchor} onClose={() => setPick(null)} label={pick.what === 'icon' ? 'Icono de la página' : 'Portada de la página'} className={pick.what === 'icon' ? 'hnt-pop--ipick' : ''} container={container}>
          {pick.what === 'icon' ? (
            <IconPicker value={page.icon} onPick={ic => { set({ icon: ic }); setPick(null); }} onRemove={page.icon ? () => { set({ icon: '' }); setPick(null); } : undefined} />
          ) : (
            <div className="hnt-cover-pick">
              <div className="hnt-pop-head"><span>Portada</span></div>
              <div className="hnt-cover-grid" role="listbox" aria-label="Elige una portada">
                {COVERS.map(c => (
                  <button key={c} type="button" role="option" aria-selected={page.cover === c} className={`${coverClass(c)} ${page.cover === c ? 'is-on' : ''}`}
                    onClick={() => { set({ cover: c }); setPick(null); }}><span>{COVER_LABEL[c] ?? c}</span></button>
                ))}
              </div>
            </div>
          )}
        </Popover>
      ) : null}
    </article>
  );
}
