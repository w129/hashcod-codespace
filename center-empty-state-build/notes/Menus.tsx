// Menús del editor: «/» (insertar o convertir bloque), menú del bloque (⋮⋮) y barra de formato sobre la selección. Patrón de
// menú de comandos de Watermelon UI (lista agrupada, vista previa del atajo, navegación con flechas) adaptado a los tokens hnt.
import React, { useEffect, useRef, useState } from 'react';
import { COLORS, COMMANDS, GROUP_LABEL, TURN_INTO, type Command } from './commands';
import { ArrowDownIcon, ArrowUpIcon, BoldIcon, ChevronIcon, CodeIcon, CopyIcon, DuplicateIcon, ItalicIcon, LinkIcon, PaletteIcon, StrikeIcon, TrashIcon, TurnIcon, UnderlineIcon } from './icons';
import { Popover, type Anchor } from './Popover';
import { safeHref, type Mark } from './rich';
import type { Block, BlockType, Color } from './types';

export function SlashMenu({ items, index, anchor, container, onHover, onPick, onClose }: {
  items: readonly Command[]; index: number; anchor: Anchor; container: HTMLElement | null;
  onHover: (i: number) => void; onPick: (c: Command) => void; onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }); }, [index]);
  let lastGroup = '';
  return (
    <Popover anchor={anchor} onClose={onClose} label="Bloques" className="hnt-slash" container={container}>
      <div ref={list} className="hnt-slash-list" role="listbox" aria-label="Elige un bloque" id="hnt-slash-list">
        {items.length === 0 ? <p className="hnt-slash-empty">Sin resultados</p> : items.map((c, i) => {
          const head = c.group !== lastGroup ? GROUP_LABEL[c.group] : '';
          lastGroup = c.group;
          return (
            <React.Fragment key={c.type}>
              {head ? <div className="hnt-slash-group">{head}</div> : null}
              <button type="button" role="option" aria-selected={i === index} id={`hnt-slash-${c.type}`}
                className={`hnt-slash-item ${i === index ? 'is-active' : ''}`}
                onMouseDown={e => e.preventDefault()} onMouseEnter={() => onHover(i)} onClick={() => onPick(c)}>
                <span className="hnt-slash-glyph" aria-hidden="true"><c.icon /></span>
                <span className="hnt-slash-text"><strong>{c.label}</strong><small>{c.hint}</small></span>
                {c.badge ? <kbd className="hnt-slash-badge" aria-hidden="true">{c.badge}</kbd> : null}
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </Popover>
  );
}

export type BlockAction =
  | { kind: 'turn'; type: BlockType } | { kind: 'color'; color: Color } | { kind: 'duplicate' } | { kind: 'delete' }
  | { kind: 'up' } | { kind: 'down' } | { kind: 'copy' };

export function BlockMenu({ block, anchor, container, onAction, onClose }: {
  block: Block; anchor: Anchor; container: HTMLElement | null; onAction: (a: BlockAction) => void; onClose: () => void;
}) {
  const [sub, setSub] = useState<'' | 'turn' | 'color'>('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [sub]);
  const turnable = TURN_INTO.has(block.type);
  const textual = turnable && block.type !== 'code' && block.type !== 'equation';
  return (
    <Popover anchor={anchor} onClose={onClose} label="Acciones del bloque" className="hnt-blockmenu" container={container}>
      <div ref={box}>
      {sub === '' ? (
        <div className="hnt-menu" role="menu">
          {turnable ? (
            <button type="button" role="menuitem" onClick={() => setSub('turn')}><TurnIcon /> <span className="hnt-menu-label-text">Convertir en</span> <ChevronIcon className="hnt-menu-end" /></button>
          ) : null}
          {textual ? <button type="button" role="menuitem" onClick={() => setSub('color')}><PaletteIcon /> <span className="hnt-menu-label-text">Color</span> <ChevronIcon className="hnt-menu-end" /></button> : null}
          <button type="button" role="menuitem" onClick={() => onAction({ kind: 'duplicate' })}><DuplicateIcon /> Duplicar</button>
          {block.type === 'code' ? <button type="button" role="menuitem" onClick={() => onAction({ kind: 'copy' })}><CopyIcon /> Copiar código</button> : null}
          <button type="button" role="menuitem" onClick={() => onAction({ kind: 'up' })}><ArrowUpIcon /> Mover arriba</button>
          <button type="button" role="menuitem" onClick={() => onAction({ kind: 'down' })}><ArrowDownIcon /> Mover abajo</button>
          <div className="hnt-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="is-danger" onClick={() => onAction({ kind: 'delete' })}><TrashIcon /> Eliminar</button>
        </div>
      ) : sub === 'turn' ? (
        <div className="hnt-menu" role="menu" aria-label="Convertir en">
          <button type="button" className="hnt-menu-back" onClick={() => setSub('')}>‹ Convertir en</button>
          {COMMANDS.filter(c => TURN_INTO.has(c.type)).map(c => (
            <button key={c.type} type="button" role="menuitemradio" aria-checked={c.type === block.type} onClick={() => onAction({ kind: 'turn', type: c.type })}>
              <span className="hnt-slash-glyph is-small" aria-hidden="true"><c.icon /></span> <span className="hnt-menu-label-text">{c.label}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="hnt-menu" role="menu" aria-label="Color">
          <button type="button" className="hnt-menu-back" onClick={() => setSub('')}>‹ Color</button>
          <div className="hnt-menu-label">Texto</div>
          {COLORS.map(c => (
            <button key={c.id} type="button" role="menuitemradio" aria-checked={(block.color || 'default') === c.id} onClick={() => onAction({ kind: 'color', color: c.id })}>
              <span className={`hnt-swatch hnt-c-${c.id}`} aria-hidden="true">A</span> {c.label}
            </button>
          ))}
          <div className="hnt-menu-label">Fondo</div>
          {COLORS.filter(c => c.id !== 'default').map(c => (
            <button key={c.id} type="button" role="menuitemradio" aria-checked={block.color === `${c.id}_bg`} onClick={() => onAction({ kind: 'color', color: `${c.id}_bg` as Color })}>
              <span className={`hnt-swatch hnt-c-${c.id}_bg`} aria-hidden="true">A</span> Fondo {c.label.toLowerCase()}
            </button>
          ))}
        </div>
      )}
      </div>
    </Popover>
  );
}

const MARK_BUTTONS: ReadonlyArray<{ mark: Mark; label: string; glyph: React.ReactNode; keys: string }> = [
  { mark: 'b', label: 'Negrita', glyph: <BoldIcon />, keys: 'Ctrl+B' },
  { mark: 'i', label: 'Cursiva', glyph: <ItalicIcon />, keys: 'Ctrl+I' },
  { mark: 'u', label: 'Subrayado', glyph: <UnderlineIcon />, keys: 'Ctrl+U' },
  { mark: 's', label: 'Tachado', glyph: <StrikeIcon />, keys: 'Ctrl+Mayús+S' },
  { mark: 'code', label: 'Código', glyph: <CodeIcon />, keys: 'Ctrl+E' },
];

export interface ToolbarState { id: string; start: number; end: number; anchor: Anchor; marks: Record<Mark, boolean>; color: string; href: string; linkOpen?: boolean }

export function InlineToolbar({ state, container, onMark, onColor, onLink, onLinkOpen }: {
  state: ToolbarState; container: HTMLElement | null;
  onMark: (m: Mark) => void; onColor: (c: Color) => void; onLink: (href: string) => void; onLinkOpen: (open: boolean) => void;
}) {
  const [colors, setColors] = useState(false);
  const [href, setHref] = useState(state.href);
  const [error, setError] = useState('');
  useEffect(() => { setHref(state.href); setError(''); }, [state.href, state.linkOpen]);
  const keep = (e: React.MouseEvent) => e.preventDefault(); // no perder la selección del texto
  return (
    <Popover anchor={state.anchor} onClose={() => { setColors(false); onLinkOpen(false); }} label="Formato del texto" className="hnt-toolbar" placement="above" container={container}>
      {state.linkOpen ? (
        <form className="hnt-toolbar-link" onSubmit={e => {
          e.preventDefault();
          const v = href.trim();
          if (v && !safeHref(v)) { setError('Usa un enlace https://, mailto: o #ancla.'); return; }
          onLink(v);
        }}>
          <LinkIcon />
          <input autoFocus value={href} onChange={e => setHref(e.target.value)} placeholder="https://…" aria-label="Dirección del enlace" />
          <button type="submit" className="hnt-btn hnt-btn--primary">Aplicar</button>
          {state.href ? <button type="button" className="hnt-btn" onClick={() => onLink('')}>Quitar</button> : null}
          {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
        </form>
      ) : (
        <div className="hnt-toolbar-row" role="toolbar" aria-label="Formato">
          {MARK_BUTTONS.map(b => (
            <button key={b.mark} type="button" className={state.marks[b.mark] ? 'is-on' : ''} aria-pressed={state.marks[b.mark]}
              aria-label={`${b.label} (${b.keys})`} title={`${b.label} · ${b.keys}`} onMouseDown={keep} onClick={() => onMark(b.mark)}>{b.glyph}</button>
          ))}
          <span className="hnt-toolbar-sep" aria-hidden="true" />
          <button type="button" className={state.href ? 'is-on' : ''} aria-label="Enlace (Ctrl+K)" title="Enlace · Ctrl+K" onMouseDown={keep} onClick={() => onLinkOpen(true)}><LinkIcon /></button>
          <button type="button" aria-label="Color" aria-expanded={colors} title="Color" onMouseDown={keep} onClick={() => setColors(c => !c)}>
            <span className={`hnt-swatch hnt-c-${state.color || 'default'}`}>A</span>
          </button>
          {colors ? (
            <div className="hnt-toolbar-colors" role="group" aria-label="Colores">
              {COLORS.map(c => <button key={c.id} type="button" onMouseDown={keep} onClick={() => onColor(c.id)} aria-label={c.label} title={c.label}><span className={`hnt-swatch hnt-c-${c.id}`}>A</span></button>)}
              {COLORS.filter(c => c.id !== 'default').map(c => <button key={c.id + '_bg'} type="button" onMouseDown={keep} onClick={() => onColor(`${c.id}_bg` as Color)} aria-label={`Fondo ${c.label.toLowerCase()}`} title={`Fondo ${c.label.toLowerCase()}`}><span className={`hnt-swatch hnt-c-${c.id}_bg`}>A</span></button>)}
            </div>
          ) : null}
        </div>
      )}
    </Popover>
  );
}
