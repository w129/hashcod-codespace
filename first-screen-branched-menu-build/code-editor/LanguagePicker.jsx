// Selector de lenguaje del editor de código: al tocar el lenguaje en la barra de estado sube una barra con todos los lenguajes de
// Hashcod Command y sus iconos (code-editor/languages.js), con buscador, el actual marcado y manejo con teclado (flechas, Enter, Esc).
// Patrón de lista de opciones con búsqueda (combobox + listbox, como el Command/Combobox de shadcn/ui), adaptado a la plataforma.
import React from 'react';
import { createPortal } from 'react-dom';
import { LANGUAGES } from './languages';
import { PythonIcon, JavaIcon, JavaScriptIcon, CssIcon, HtmlIcon, ReactIcon } from './language-icons';

const SVG = { python: PythonIcon, java: JavaIcon, javascript: JavaScriptIcon, css: CssIcon, html: HtmlIcon, react: ReactIcon };
const GROUPS = [
  ['main', 'Bloques principales', l => ['react', 'javascript', 'css', 'java', 'html', 'python'].includes(l.id)],
  ['more', 'Más lenguajes', l => !l.badge && !l.svg],
  ['modern', 'Lenguajes modernos', l => Boolean(l.badge) && !['yaml', 'xml', 'txt'].includes(l.id)],
  ['other', 'Otros', l => ['yaml', 'xml', 'txt'].includes(l.id)],
];
const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** El icono de un lenguaje, igual que en los bloques de Hashcod Command. */
export function LangIcon({ lang }) {
  if (lang.svg && SVG[lang.svg]) { const C = SVG[lang.svg]; return <span className="hce-lang-icon" aria-hidden="true"><C /></span>; }
  if (lang.icon) return <img className="hce-lang-icon" src={lang.icon} alt="" aria-hidden="true" width="18" height="18" loading="lazy" decoding="async" />;
  return <span className="hce-lang-icon hce-lang-badge" aria-hidden="true">{lang.badge || lang.label.slice(0, 2)}</span>;
}

export default function LanguagePicker({ value, onChange }) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const [pos, setPos] = React.useState(null);
  const button = React.useRef(null), panel = React.useRef(null), list = React.useRef(null);

  const results = React.useMemo(() => {
    const q = fold(query.trim());
    return q ? LANGUAGES.filter(l => fold(l.label).includes(q) || l.ext.includes(q) || l.id.includes(q)) : LANGUAGES;
  }, [query]);
  // Con búsqueda, lista plana; sin ella, agrupada como en Hashcod Command.
  const sections = React.useMemo(() => (query.trim()
    ? [['results', `${results.length} ${results.length === 1 ? 'lenguaje' : 'lenguajes'}`, results]]
    : GROUPS.map(([key, title, test]) => [key, title, LANGUAGES.filter(test)]).filter(([, , items]) => items.length)), [query, results]);
  const flat = React.useMemo(() => sections.flatMap(([, , items]) => items), [sections]);

  const place = React.useCallback(() => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const width = 280;
    setPos({ bottom: Math.round(window.innerHeight - r.top + 6), left: Math.round(Math.max(8, Math.min(r.left - 8, window.innerWidth - width - 8))),
      maxHeight: Math.round(Math.max(200, Math.min(420, r.top - 16))), width });
  }, []);
  const show = () => { setQuery(''); setActive(Math.max(0, LANGUAGES.findIndex(l => l.id === value.id))); place(); setOpen(true); };
  const hide = (focusButton = true) => { setOpen(false); if (focusButton) button.current?.focus(); };
  const choose = lang => { hide(); if (lang.id !== value.id) onChange(lang.id); };

  React.useLayoutEffect(() => {
    if (!open) return undefined;
    const onDoc = e => { if (!panel.current?.contains(e.target) && !button.current?.contains(e.target)) setOpen(false); };
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', onDoc);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', onDoc); };
  }, [open, place]);
  // El activo siempre a la vista.
  React.useEffect(() => {
    if (!open) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, sections]);
  React.useEffect(() => { if (open && !query) setActive(Math.max(0, flat.findIndex(l => l.id === value.id))); else setActive(0); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(flat.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[active]) choose(flat[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
    else if (e.key === 'Tab') hide(false);
  };

  let index = -1;
  return <>
    <button ref={button} type="button" className="hce-lang-btn" aria-haspopup="listbox" aria-expanded={open} aria-controls="hashcodLanguagePicker"
      aria-label={`Lenguaje: ${value.label}. Cambiar el lenguaje`} title="Cambiar el lenguaje (cambia la extensión del archivo)" onClick={() => (open ? hide() : show())}>
      <LangIcon lang={value} />
      <span>{value.label}</span>
      <svg className="hce-lang-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 7.5 6 4.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {open && pos && createPortal(<div ref={panel} className="hce-picker" style={{ bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
      role="dialog" aria-label="Elegir el lenguaje">
      <div className="hce-picker-search">
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
        <input autoFocus value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onKey} placeholder={`Buscar entre ${LANGUAGES.length} lenguajes…`}
          role="combobox" aria-expanded="true" aria-controls="hashcodLanguagePicker" aria-activedescendant={flat[active] ? `hce-lang-${flat[active].id}` : undefined}
          aria-label="Buscar lenguaje" spellCheck={false} autoComplete="off" />
      </div>
      <div ref={list} id="hashcodLanguagePicker" className="hce-picker-list" role="listbox" aria-label="Lenguajes">
        {flat.length === 0 && <p className="hce-picker-empty">Ningún lenguaje coincide con «{query}».</p>}
        {sections.map(([key, title, items]) => <div key={key} role="group" aria-label={title}>
          <p className="hce-picker-group" aria-hidden="true">{title}</p>
          {items.map(l => {
            index += 1;
            const i = index, current = l.id === value.id;
            return <div key={l.id} id={`hce-lang-${l.id}`} data-index={i} role="option" aria-selected={current} className={`hce-picker-option${i === active ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(l)}>
              <LangIcon lang={l} />
              <span className="hce-picker-label">{l.label}</span>
              <span className="hce-picker-ext">{l.id === 'dockerfile' ? 'Dockerfile' : `.${l.ext}`}</span>
              {current && <svg className="hce-picker-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
            </div>;
          })}
        </div>)}
      </div>
    </div>, document.body)}
  </>;
}
