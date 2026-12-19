// Ventanita de iconos del título (se abre hacia la derecha del árbol africano del canal de números, o del icono ya puesto). Como el
// selector de icono de página de Notion: buscador, colores (negro el predeterminado) y la cuadrícula de iconos lineales por grupos;
// al tocar uno se pone a la derecha del título (se guarda en la cabecera «---», ver title-icons.mjs). Patrón Popover de shadcn/ui
// con el acabado de los menús de Watermelon UI. Teclado: buscar, Tab a los colores y a la cuadrícula, flechas, Enter, Esc.
import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import Popover from './Popover';
import { TITLE_ICON_GROUPS, TITLE_ICON_COLORS, TITLE_ICON_SIZE, titleIcon } from './title-icons.mjs';

const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const COLS = 8;

export default function TitleIconPicker({ anchorEl, current, dark, onPick, onRemove, onClose }) {
  const anchor = React.useMemo(() => ({ current: anchorEl }), [anchorEl]);
  const [query, setQuery] = React.useState('');
  const [color, setColor] = React.useState(current?.color || null);
  const [size, setSize] = React.useState(current?.size || TITLE_ICON_SIZE.default);
  const grid = React.useRef(null);
  const groups = React.useMemo(() => {
    const q = fold(query.trim());
    return TITLE_ICON_GROUPS.map(g => ({ ...g, icons: g.icons.filter(([id, name, , keys]) => !q || fold(`${id} ${name} ${keys} ${g.name}`).includes(q)) })).filter(g => g.icons.length);
  }, [query]);
  const total = groups.reduce((n, g) => n + g.icons.length, 0);
  const swatch = TITLE_ICON_COLORS.find(c => c.value === color) || TITLE_ICON_COLORS[0];
  const pickColor = c => { setColor(c.value); if (current?.icon) onPick(current.icon, c.value, size, false); };
  // Tamaño: se ve al momento en el editor y en la vista previa (con icono puesto); sin icono, se usa al elegir uno.
  const changeSize = v => { const n = Math.max(TITLE_ICON_SIZE.min, Math.min(TITLE_ICON_SIZE.max, Number(v) || TITLE_ICON_SIZE.default)); setSize(n); if (current?.icon) onPick(current.icon, color, n, false); };
  const shown = current?.icon && titleIcon(current.icon);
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
    <div className="hce-ti-size">
      <span className="hce-ti-size-label">Tamaño</span>
      <button type="button" className="hce-ti-size-step" aria-label="Más pequeño" disabled={size <= TITLE_ICON_SIZE.min} onClick={() => changeSize(size - TITLE_ICON_SIZE.step)}>−</button>
      <input type="range" min={TITLE_ICON_SIZE.min} max={TITLE_ICON_SIZE.max} step={TITLE_ICON_SIZE.step} value={size} aria-label="Tamaño del icono" aria-valuetext={`${size} píxeles`}
        onChange={e => changeSize(e.target.value)} style={{ '--p': `${((size - TITLE_ICON_SIZE.min) / (TITLE_ICON_SIZE.max - TITLE_ICON_SIZE.min)) * 100}%` } as React.CSSProperties} />
      <button type="button" className="hce-ti-size-step" aria-label="Más grande" disabled={size >= TITLE_ICON_SIZE.max} onClick={() => changeSize(size + TITLE_ICON_SIZE.step)}>+</button>
      <output className="hce-ti-size-value" aria-live="polite">{size} px</output>
      <span className="hce-ti-size-preview" aria-hidden="true" style={color ? { color } : undefined}>{shown && <HugeiconsIcon icon={shown.icon as any} size={size} strokeWidth={1.6} />}</span>
    </div>
    <div className="hce-ti-colors" role="radiogroup" aria-label="Color del icono">
      {TITLE_ICON_COLORS.map(c => <button key={c.id} type="button" role="radio" aria-checked={c.value === color} aria-label={c.name} title={c.name}
        className="hce-ti-swatch" data-color={c.id} style={{ '--sw': c.swatch || c.value } as React.CSSProperties} onClick={() => pickColor(c)} />)}
    </div>
    <div ref={grid} className={`hce-ti-grid${color ? '' : ' is-default'}`} style={color ? { color } : undefined} onKeyDown={onGridKey}>
      {total === 0 && <p className="hce-ti-empty">Ningún icono coincide con «{query}».</p>}
      {groups.map(g => <section key={g.name} aria-label={g.name}>
        <p className="hce-ti-group">{g.name}</p>
        <div className="hce-ti-row">
          {g.icons.map(([id, name, icon]: any[]) => <button key={id} type="button" className={`hce-ti-cell${current?.icon === id ? ' is-current' : ''}`} data-icon={id}
            aria-label={name} title={name} aria-pressed={current?.icon === id} onClick={() => onPick(id, color, size, true)}>
            <HugeiconsIcon icon={icon} size={18} strokeWidth={1.6} aria-hidden="true" />
          </button>)}
        </div>
      </section>)}
    </div>
    <p className="hce-ti-foot">Color: <b>{swatch.name}</b> · Tamaño: <b>{size} px</b> · se guarda en la cabecera <code>---</code></p>
  </Popover>;
}
