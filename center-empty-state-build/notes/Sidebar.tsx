// Barra lateral de Notas, con la estructura de la de Notion: buscar, inicio, Códigos fijada, favoritos, árbol de páginas,
// papelera y «Nueva página». En pantallas chicas es un cajón que se cierra al elegir.
import React, { useMemo, useState } from 'react';
import { tree, type TreeNode } from './blocks';
import { ChevronIcon, GalleryIcon, KeyIcon, LockIcon, PageIcon, PencilMarkIcon, PlusIcon, SearchIcon, SidebarIcon, StarIcon, TrashIcon } from './icons';
import type { Summary } from './types';
import { Glyph } from './glyph';

export type View = { kind: 'home' } | { kind: 'page'; id: string } | { kind: 'trash' };

export function Sidebar({ pages, trashCount, view, open, onClose, onOpen, onHome, onTrash, onSearch, onNew }: {
  pages: readonly Summary[]; trashCount: number; view: View; open: boolean; onClose: () => void;
  onOpen: (id: string) => void; onHome: () => void; onTrash: () => void; onSearch: () => void; onNew: (parent?: string) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const codes = pages.find(p => p.kind === 'codes');
  const favorites = pages.filter(p => p.favorite && p.kind !== 'codes');
  const roots = useMemo(() => tree(pages.filter(p => p.kind !== 'codes')), [pages]);
  const current = view.kind === 'page' ? view.id : '';

  const row = (n: TreeNode<Summary>, depth: number): React.ReactNode => {
    const p = n.item;
    const isOpen = !!expanded[p.id];
    return (
      <li key={p.id}>
        <div className={`hnt-side-row ${current === p.id ? 'is-current' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}>
          <button type="button" className={`hnt-side-twist ${isOpen ? 'is-open' : ''}`} aria-label={isOpen ? `Cerrar ${p.title || 'Sin título'}` : `Abrir ${p.title || 'Sin título'}`}
            aria-expanded={isOpen} onClick={() => setExpanded(e => ({ ...e, [p.id]: !isOpen }))}><ChevronIcon /></button>
          <button type="button" className="hnt-side-link" aria-current={current === p.id ? 'page' : undefined} onClick={() => onOpen(p.id)}>
            <span className="hnt-side-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span>
            <span className="hnt-side-title">{p.title || 'Sin título'}</span>
          </button>
          <button type="button" className="hnt-side-add" aria-label={`Nueva página dentro de ${p.title || 'Sin título'}`} title="Nueva página dentro"
            onClick={() => { setExpanded(e => ({ ...e, [p.id]: true })); onNew(p.id); }}><PlusIcon /></button>
        </div>
        {isOpen ? (
          n.children.length ? <ul>{n.children.map(c => row(c, depth + 1))}</ul> : <p className="hnt-side-none" style={{ paddingLeft: 36 + depth * 14 }}>Sin páginas dentro</p>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <div className={`hnt-side-scrim ${open ? 'is-open' : ''}`} onClick={onClose} aria-hidden="true" />
      <nav className={`hnt-side ${open ? 'is-open' : ''}`} aria-label="Notas">
        <div className="hnt-side-head">
          <span className="hnt-side-space"><span className="hnt-side-avatar" aria-hidden="true"><PencilMarkIcon /></span><span>Mis notas</span></span>
          <button type="button" className="hnt-icon-btn" onClick={onClose} aria-label="Cerrar la barra lateral" title="Cerrar barra lateral"><SidebarIcon /></button>
        </div>
        <div className="hnt-side-private"><LockIcon /> Solo tu cuenta puede verlas</div>
        <div className="hnt-side-nav">
          <button type="button" className="hnt-side-item" onClick={onSearch}><SearchIcon /> Buscar <kbd>Ctrl K</kbd></button>
          <button type="button" className={`hnt-side-item ${view.kind === 'home' ? 'is-current' : ''}`} onClick={onHome}><GalleryIcon /> Inicio</button>
          {codes ? (
            <button type="button" className={`hnt-side-item ${current === codes.id ? 'is-current' : ''}`} onClick={() => onOpen(codes.id)}>
              <KeyIcon /> Códigos {codes.codes ? <span className="hnt-side-count">{codes.codes}</span> : null}
            </button>
          ) : null}
        </div>
        <div className="hnt-side-scroll">
          {favorites.length ? (
            <section>
              <h3 className="hnt-side-label">Favoritos</h3>
              <ul>{favorites.map(p => (
                <li key={p.id}><div className={`hnt-side-row ${current === p.id ? 'is-current' : ''}`}>
                  <span className="hnt-side-twist is-blank" aria-hidden="true"><StarIcon filled /></span>
                  <button type="button" className="hnt-side-link" onClick={() => onOpen(p.id)}>
                    <span className="hnt-side-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span><span className="hnt-side-title">{p.title || 'Sin título'}</span>
                  </button>
                </div></li>
              ))}</ul>
            </section>
          ) : null}
          <section>
            <h3 className="hnt-side-label">Páginas</h3>
            {roots.length ? <ul>{roots.map(n => row(n, 0))}</ul> : <p className="hnt-side-none">Todavía no hay páginas.</p>}
          </section>
        </div>
        <div className="hnt-side-foot">
          <button type="button" className={`hnt-side-item ${view.kind === 'trash' ? 'is-current' : ''}`} onClick={onTrash}>
            <TrashIcon /> Papelera {trashCount ? <span className="hnt-side-count">{trashCount}</span> : null}
          </button>
          <button type="button" className="hnt-side-new" onClick={() => onNew()}><PlusIcon /> Nueva página</button>
        </div>
      </nav>
    </>
  );
}
