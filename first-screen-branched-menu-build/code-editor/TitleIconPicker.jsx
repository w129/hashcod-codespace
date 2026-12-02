// Ventanita de iconos del título (se abre hacia la derecha del árbol africano del canal de números, o del icono ya puesto). Como el
// selector de icono de página de Notion: buscador, colores (negro el predeterminado) y la cuadrícula de iconos lineales por grupos;
// al tocar uno se pone a la derecha del título (se guarda en la cabecera «---», ver title-icons.mjs). Patrón Popover de shadcn/ui
// con el acabado de los menús de Watermelon UI. Teclado: buscar, Tab a los colores y a la cuadrícula, flechas, Enter, Esc.
import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import Popover from './Popover';
import { TITLE_ICON_GROUPS, TITLE_ICON_COLORS } from './title-icons.mjs';

const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const COLS = 8;

export default function TitleIconPicker({ anchorEl, current, dark, onPick, onRemove, onClose }) {
  const anchor = React.useMemo(() => ({ current: anchorEl }), [anchorEl]);
  const [query, setQuery] = React.useState('');
  const [color, setColor] = React.useState(current?.color || null);
  const grid = React.useRef(null);
  const groups = React.useMemo(() => {
    const q = fold(query.trim());
    return TITLE_ICON_GROUPS.map(g => ({ ...g, icons: g.icons.filter(([id, name, , keys]) => !q || fold(`${id} ${name} ${keys} ${g.name}`).includes(q)) })).filter(g => g.icons.length);
  }, [query]);
  const total = groups.reduce((n, g) => n + g.icons.length, 0);
  const swatch = TITLE_ICON_COLORS.find(c => c.value === color) || TITLE_ICON_COLORS[0];
  const pickColor = c => { setColor(c.value); if (current?.icon) onPick(current.icon, c.value, false); };
  const onGridKey = e => {
    const cells = [...grid.current.querySelectorAll('.hce-ti-cell')], i = cells.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }[e.key];
    if (step === undefined || i < 0) return;
    e.preventDefault();
    cells[Math.max(0, Math.min(cells.length - 1, i + step))]?.focus();
  };
  return <Popover anchor={anchor} onClose={onClose} dark={dark} placement="right" width={318} role="dialog" label="Icono del título" className="hce-ti" keepTab focusFirst=".hce-ti-search input">
    <div className="hce-ti-head">
      <b>Icono del título</b>
      {current?.icon && <button type="button" className="hce-ti-remove" onClick={() => onRemove()}>Quitar</button>}
    </div>
    <label className="hce-ti-search">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" fill="none" /><path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar icono…" aria-label="Buscar icono" spellCheck={false} autoComplete="off"
        onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); grid.current?.querySelector('.hce-ti-cell')?.focus(); } }} />
    </label>
    <div className="hce-ti-colors" role="radiogroup" aria-label="Color del icono">
      {TITLE_ICON_COLORS.map(c => <button key={c.id} type="button" role="radio" aria-checked={c.value === color} aria-label={c.name} title={c.name}
        className="hce-ti-swatch" data-color={c.id} style={{ '--sw': c.swatch || c.value }} onClick={() => pickColor(c)} />)}
    </div>
    <div ref={grid} className={`hce-ti-grid${color ? '' : ' is-default'}`} style={color ? { color } : undefined} onKeyDown={onGridKey}>
      {total === 0 && <p className="hce-ti-empty">Ningún icono coincide con «{query}».</p>}
      {groups.map(g => <section key={g.name} aria-label={g.name}>
        <p className="hce-ti-group">{g.name}</p>
        <div className="hce-ti-row">
          {g.icons.map(([id, name, icon]) => <button key={id} type="button" className={`hce-ti-cell${current?.icon === id ? ' is-current' : ''}`} data-icon={id}
            aria-label={name} title={name} aria-pressed={current?.icon === id} onClick={() => onPick(id, color, true)}>
            <HugeiconsIcon icon={icon} size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>)}
        </div>
      </section>)}
    </div>
    <p className="hce-ti-foot">Color: <b>{swatch.name}</b> · se guarda en la cabecera <code>---</code> como <code>icon</code></p>
  </Popover>;
}
