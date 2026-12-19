// Barra de Markdown del editor (debajo de las pestañas, solo con archivos Markdown): títulos, negrita, cursiva, tachado, resaltar,
// código, listas, tareas, cita, enlace, imagen, tabla, bloque de código, línea, avisos de GitHub, índice y los «controles de
// escritura» («"» → ñ y compañía). Los botones se encienden con el formato que hay donde está el cursor. Patrón de barra de formato
// de los editores de shadcn/ui (Minimal Tiptap, MIT) con los menús de Watermelon UI; la tabla se elige en una cuadrícula como en
// Google Docs. Los mandos viven en el núcleo (code-editor/markdown-kit.js).
import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  TextBoldIcon, TextItalicIcon, TextStrikethroughIcon, HighlighterIcon, CodeIcon, LeftToRightListBulletIcon, LeftToRightListNumberIcon,
  CheckListIcon, QuoteDownIcon, Link01Icon, Image01Icon, Table01Icon, SourceCodeIcon, SolidLine01Icon, Alert01Icon, ListViewIcon,
  KeyboardIcon, HeadingIcon, TextWrapIcon, Copy01Icon, Tick02Icon, TranslateIcon,
} from '@hugeicons/core-free-icons';
import Popover from './Popover';
import FolderSyncButton from './FolderSyncButton';
import MarkdownContainerIcon from './MarkdownContainerIcon';
import MarkdownPythonIcon from './MarkdownPythonIcon';
import MarkdownJavaIcon from './MarkdownJavaIcon';
import MarkdownCIcon from './MarkdownCIcon';
import MarkdownPDFIcon from './MarkdownPDFIcon';
import MarkdownPNGIcon from './MarkdownPNGIcon';
import MarkdownHTMLIcon from './MarkdownHTMLIcon';
import MarkdownJSONIcon from './MarkdownJSONIcon';
import MarkdownSkillZipIcon from './MarkdownSkillZipIcon';
import MarkdownGitHubIcon from './MarkdownGitHubIcon';
import MarkdownQrButton from './MarkdownQrButton';
import MarkdownGraphifyIcon from './MarkdownGraphifyIcon';
import MarkdownGitDockButton from './MarkdownGitDockButton';
import MarkdownPsotButton from './MarkdownPsotButton';
import { TraceIcon } from './MarkdownTracePicker';

const Icon = ({ icon, size = 15 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.8} aria-hidden="true" />;

/** Controles de escritura (todos encendidos al principio; se recuerdan). El primero, pedido así: «"» se vuelve ñ. */
export const WRITING_RULES = [
  { id: 'enye', from: '"', to: 'ñ', label: 'Comillas → ñ', hint: 'La tecla " escribe ñ (Ñ con Bloq Mayús o en palabras en mayúsculas)' },
  { id: 'dashes', from: '--', to: '—', label: 'Raya', hint: 'Dos guiones después de una palabra' },
  { id: 'ellipsis', from: '...', to: '…', label: 'Puntos suspensivos', hint: 'Tres puntos seguidos' },
  { id: 'guillemets', from: '<< >>', to: '« »', label: 'Comillas españolas', hint: 'Dobles signos de menor y mayor' },
  { id: 'symbols', from: '(c)', to: '©', label: 'Símbolos', hint: '(c) → ©, (r) → ®, (tm) → ™' },
  { id: 'inverted', from: '?', to: '¿…?', label: '¿ ¡ de apertura', hint: 'Al cerrar con ? o ! se abre la oración' },
];
export const DEFAULT_RULES = Object.fromEntries(WRITING_RULES.map(r => [r.id, true]));

const HEADINGS = [{ n: 0, label: 'Párrafo' }, ...[1, 2, 3, 4, 5, 6].map(n => ({ n, label: `Título ${n}` }))];
const ALERTS = [
  { id: 'NOTE', label: 'Nota', hint: 'Información que conviene ver', color: '#0969da' },
  { id: 'TIP', label: 'Consejo', hint: 'Una forma mejor de hacerlo', color: '#1a7f37' },
  { id: 'IMPORTANT', label: 'Importante', hint: 'Lo que no hay que pasar por alto', color: '#8250df' },
  { id: 'WARNING', label: 'Advertencia', hint: 'Necesita atención enseguida', color: '#9a6700' },
  { id: 'CAUTION', label: 'Precaución', hint: 'Riesgos o consecuencias', color: '#cf222e' },
];
const GRID_COLS = 8, GRID_ROWS = 6;
const Caret = () => <svg className="hce-md-caret" width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;

function TableGrid({ onPick }) {
  const [at, setAt] = React.useState({ c: 3, r: 2 });
  const onKey = e => {
    const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (d) { e.preventDefault(); setAt(p => ({ c: Math.min(GRID_COLS, Math.max(1, p.c + d[0])), r: Math.min(GRID_ROWS, Math.max(1, p.r + d[1])) })); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(at); }
  };
  return <div className="hce-md-grid-wrap">
    <div className="hce-md-grid" role="grid" aria-label="Tamaño de la tabla" onKeyDown={onKey}>
      {Array.from({ length: GRID_ROWS }, (_, r) => <div key={r} role="row" className="hce-md-grid-row">
        {Array.from({ length: GRID_COLS }, (_, c) => {
          const on = c < at.c && r < at.r, focus = c === at.c - 1 && r === at.r - 1;
          return <button key={c} type="button" role="gridcell" tabIndex={focus ? 0 : -1} aria-selected={on} aria-label={`${c + 1} columnas por ${r + 1} filas`}
            className={`hce-md-cell${on ? ' is-on' : ''}`} onMouseEnter={() => setAt({ c: c + 1, r: r + 1 })} onFocus={() => setAt({ c: c + 1, r: r + 1 })} onClick={() => onPick({ c: c + 1, r: r + 1 })} />;
        })}
      </div>)}
    </div>
    <p className="hce-md-grid-label" aria-live="polite"><b>{at.c}</b> {at.c === 1 ? 'columna' : 'columnas'} × <b>{at.r}</b> {at.r === 1 ? 'fila' : 'filas'} <small>+ encabezado</small></p>
  </div>;
}

export function TokenizeRocketIcon(){return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 14c-1 1-2 3-2 7 4 0 6-1 7-2m0-6L6 10l3-4h5m-1 13 3 3 4-3v-5M9 13c2-5 6-10 13-11 0 7-5 12-10 14Z"/><circle cx="16" cy="8" r="2"/></svg>;}

export default function MarkdownBar({ formats, onCmd, rules, onRules, dark, onTrace, wrap, copied, onWrap, syncProps, onCopy, onTokenize, tokenizing, onSendMarkdown, onExportPdf, exportingPdf, onExportPng, exportingPng, onExportHtml, exportingHtml, onExportJson, exportingJson, onExportSkill, onQrSnapshot, qrFileId, translate = 'off', translating, onTranslate, gitdock, psot }) {
  const f = formats || {};
  const [open, setOpen] = React.useState(null); // null | 'heading' | 'table' | 'alert' | 'rules'
  const refs = { heading: React.useRef(null), table: React.useRef(null), alert: React.useRef(null), rules: React.useRef(null) };
  const close = refocus => { const k = open; setOpen(null); if (refocus && k) refs[k].current?.focus(); };
  const pick = (name, arg) => { setOpen(null); onCmd(name, arg); };
  const on = Object.values(rules).filter(Boolean).length;

  // Los botones no le quitan el foco al editor (la selección sigue ahí para aplicarle el formato).
  const keep = e => e.preventDefault();
  const btn = (id, icon, label, o: any = {}) => <button key={id} type="button" className={`hce-md-btn${o.cls ? ` ${o.cls}` : ''}`} data-md={id} aria-label={label}
    title={`${label}${o.keys ? ` (${o.keys})` : ''}`} aria-pressed={o.pressed === undefined ? undefined : Boolean(o.pressed)} onMouseDown={keep} onClick={() => onCmd(id, o.arg)}>{icon}</button>;
  const menuBtn = (id, content, label, o: any = {}) => <button ref={refs[id]} type="button" className={`hce-md-btn hce-md-btn--menu${o.cls ? ` ${o.cls}` : ''}`} data-md={id} aria-label={label} title={label}
    aria-haspopup={o.popup || 'menu'} aria-expanded={open === id} onMouseDown={keep} onClick={() => setOpen(v => (v === id ? null : id))}>{content}<Caret /></button>;
  const sep = k => <span key={k} className="hce-tool-sep" aria-hidden="true" />;
  const headingLabel = f.heading ? `Título ${f.heading}` : 'Párrafo';

  const scrollKeys = e => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const bar = e.currentTarget;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); bar.scrollLeft += e.key === 'ArrowLeft' ? -80 : 80;
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault(); bar.scrollLeft = e.key === 'Home' ? 0 : bar.scrollWidth;
    }
  };

  return <div className="hce-mdbar" role="toolbar" aria-label="Formato de Markdown" aria-orientation="horizontal" tabIndex={0} onKeyDown={scrollKeys}>
    {menuBtn('heading', <><Icon icon={HeadingIcon} size={14} /><span className="hce-md-btn-text">{headingLabel}</span></>, `Estilo del texto: ${headingLabel}`, { cls: 'hce-md-btn--wide' })}
    {sep('m1')}
    {btn('bold', <Icon icon={TextBoldIcon} />, 'Negrita', { keys: 'Ctrl+B', pressed: f.bold })}
    {btn('italic', <Icon icon={TextItalicIcon} />, 'Cursiva', { keys: 'Ctrl+I', pressed: f.italic })}
    {btn('strike', <Icon icon={TextStrikethroughIcon} />, 'Tachado', { keys: 'Ctrl+Shift+X', pressed: f.strike })}
    {btn('highlight', <span className="hce-md-hl"><Icon icon={HighlighterIcon} /><i aria-hidden="true" /></span>, 'Resaltar texto', { keys: 'Ctrl+Shift+H', pressed: f.highlight })}
    {btn('code', <Icon icon={CodeIcon} />, 'Código en línea', { keys: 'Ctrl+E', pressed: f.code })}
    {sep('m2')}
    {btn('bullet', <Icon icon={LeftToRightListBulletIcon} />, 'Lista', { keys: 'Ctrl+Shift+8', pressed: f.bullet })}
    {btn('ordered', <Icon icon={LeftToRightListNumberIcon} />, 'Lista numerada', { keys: 'Ctrl+Shift+7', pressed: f.ordered })}
    {btn('task', <Icon icon={CheckListIcon} />, 'Lista de tareas', { keys: 'Ctrl+Shift+9', pressed: f.task })}
    {btn('quote', <Icon icon={QuoteDownIcon} />, 'Cita', { pressed: f.quote })}
    {sep('m3')}
    {btn('link', <Icon icon={Link01Icon} />, 'Enlace', { keys: 'Ctrl+K', pressed: f.link })}
    {btn('image', <Icon icon={Image01Icon} />, 'Imagen')}
    {menuBtn('table', <Icon icon={Table01Icon} />, 'Tabla', { popup: 'dialog' })}
    {btn('codeblock', <Icon icon={SourceCodeIcon} />, 'Bloque de código', { pressed: f.codeblock })}
    <button type="button" className="hce-md-btn" title="Insertar bloque Trace" aria-label="Insertar bloque Trace" onMouseDown={keep} onClick={onTrace}><TraceIcon size={15}/></button>
    {btn('hr', <Icon icon={SolidLine01Icon} />, 'Línea horizontal')}
    {menuBtn('alert', <Icon icon={Alert01Icon} />, 'Aviso (nota, consejo, advertencia…)')}
    {btn('toc', <Icon icon={ListViewIcon} />, 'Insertar índice de títulos')}
    {/* Traductor al inglés mientras se escribe (Bergamot en el navegador). Botón de alternar, adaptado del patrón «toggle con
        estado» de Watermelon UI / Beautiful UI: aria-pressed, aria-busy mientras descarga, y un distintivo «EN» cuando está encendido. */}
    <button key="translate" type="button" className={`hce-md-btn hce-md-btn--translate${translate === 'on' ? ' is-on' : ''}${translate === 'loading' ? ' is-loading' : ''}${translating ? ' is-working' : ''}`}
      data-md="translate" aria-pressed={translate === 'on'} aria-busy={translate === 'loading' || Boolean(translating)}
      aria-label={translate === 'on' ? 'Traductor al inglés encendido: pulsa para apagarlo' : translate === 'loading' ? 'Preparando el traductor al inglés' : 'Traducir al inglés mientras escribes'}
      title={translate === 'on' ? 'Traduciendo al inglés al terminar cada línea · Alt+Enter traduce ya la línea o la selección (pulsa para apagar)' : translate === 'loading' ? 'Preparando el traductor…' : 'Traducir al inglés mientras escribes'}
      onMouseDown={keep} onClick={() => onTranslate?.()}>
      <Icon icon={TranslateIcon} />
      {translate !== 'off' && <span className="hce-md-translate-badge" aria-hidden="true">{translate === 'loading' ? '' : 'EN'}</span>}
    </button>
    {/* GitDock (docs/GITDOCK.md): a la derecha del traductor; sube y abre los .md de la bóveda que sincroniza gitdock.exe */}
    {gitdock && <MarkdownGitDockButton dark={dark} {...gitdock} />}
    {sep('m4')}
    {menuBtn('rules', <><Icon icon={KeyboardIcon} size={14} /><span className="hce-md-btn-text">Controles</span><span className="hce-md-badge">{on}</span></>, `Controles de escritura (${on} de ${WRITING_RULES.length} activos)`, { cls: 'hce-md-btn--wide' })}
    {sep('file-actions')}
    <button type="button" className="hce-md-btn" data-md="wrap" aria-label="Ajustar líneas" title="Ajustar líneas" aria-pressed={wrap} onMouseDown={keep} onClick={onWrap}><Icon icon={TextWrapIcon} /></button>
    <FolderSyncButton {...syncProps} markdown/>
    <button type="button" className={`hce-md-btn${copied ? ' is-done' : ''}`} data-md="copy" aria-label={copied ? 'Copiado' : 'Copiar'} title={copied ? 'Copiado' : 'Copiar'} onMouseDown={keep} onClick={onCopy}><Icon icon={copied ? Tick02Icon : Copy01Icon} /></button>
    <button type="button" className="hce-md-btn" data-md="tokenize" aria-label="Tokenizar archivo actual" title="Tokenizar archivo actual" disabled={tokenizing} aria-busy={Boolean(tokenizing)} onMouseDown={keep} onClick={onTokenize}><TokenizeRocketIcon /></button>
    <button type="button" className="hce-md-btn" data-md="send-markdown" aria-label="Enviar Markdown" title="Enviar y recibir Markdown entre dispositivos" onMouseDown={keep} onClick={onSendMarkdown}><MarkdownContainerIcon /></button>
    {btn('python-block', <MarkdownPythonIcon />, 'Insertar bloque Python')}
    {btn('java-block', <MarkdownJavaIcon />, 'Insertar bloque Java')}
    {btn('c-block', <MarkdownCIcon />, 'Insertar bloque C')}
    <button type="button" className="hce-md-btn" data-md="export-pdf" aria-label="Descargar visualización en PDF" title={exportingPdf?'Generando PDF…':'Descargar visualización en PDF'} disabled={exportingPdf||exportingPng||exportingHtml||exportingJson} aria-busy={Boolean(exportingPdf)} onMouseDown={keep} onClick={onExportPdf}><MarkdownPDFIcon /></button>
    <button type="button" className="hce-md-btn" data-md="export-png" aria-label="Descargar visualización en PNG" title={exportingPng?'Generando PNG…':'Descargar visualización en PNG'} disabled={exportingPdf||exportingPng||exportingHtml||exportingJson} aria-busy={Boolean(exportingPng)} onMouseDown={keep} onClick={onExportPng}><MarkdownPNGIcon /></button>
    <button type="button" className="hce-md-btn" data-md="export-html" aria-label="Descargar visualización en HTML" title={exportingHtml?'Generando HTML…':'Descargar visualización en HTML'} disabled={exportingPdf||exportingPng||exportingHtml||exportingJson} aria-busy={Boolean(exportingHtml)} onMouseDown={keep} onClick={onExportHtml}><MarkdownHTMLIcon /></button>
    <button type="button" className="hce-md-btn" data-md="export-json" aria-label="Descargar fuente Markdown en JSON" title={exportingJson?'Generando JSON…':'Descargar fuente Markdown en JSON'} disabled={exportingPdf||exportingPng||exportingHtml||exportingJson} aria-busy={Boolean(exportingJson)} onMouseDown={keep} onClick={onExportJson}><MarkdownJSONIcon /></button>
    <button type="button" className="hce-md-btn" data-md="export-skill" aria-label="Exportar como skill (ZIP)" title="Exportar como skill: SKILL.md en un ZIP para Claude Code, Open Vetta y otros agentes" onMouseDown={keep} onClick={onExportSkill}><MarkdownSkillZipIcon /></button>
    {/* Constancia PSOT (docs/CODE_EDITOR.md): a la derecha del ZIP; emite el certificado de OpencriptG con este documento como activo */}
    {psot && <MarkdownPsotButton dark={dark} {...psot} />}
    {btn('repo-card', <MarkdownGitHubIcon />, 'Insertar repositorio de GitHub')}
    <MarkdownQrButton key={qrFileId} dark={dark} onSnapshot={onQrSnapshot}/>
    {btn('diagram-block', <MarkdownGraphifyIcon />, 'Insertar diagrama Graphify')}
    <span className="hce-toolbar-spacer" />

    {open === 'heading' && <Popover anchor={refs.heading} onClose={close} dark={dark} label="Estilo del texto" width={232}>
      {HEADINGS.map(h => <button key={h.n} type="button" role="menuitemradio" aria-checked={(f.heading || 0) === h.n} tabIndex={-1} className="hce-create-item hce-md-heading-item" data-heading={h.n} onClick={() => pick('heading', h.n)}>
        <span className={`hce-md-heading-sample is-h${h.n}`}>{h.label}</span><kbd>Ctrl+Alt+{h.n}</kbd>
      </button>)}
    </Popover>}
    {open === 'table' && <Popover anchor={refs.table} onClose={close} dark={dark} role="dialog" label="Insertar tabla" width={236} focusFirst='[role="gridcell"][tabindex="0"]'>
      <p className="hce-create-group">Insertar tabla</p>
      <TableGrid onPick={({ c, r }) => pick('table', { cols: c, rows: r })} />
    </Popover>}
    {open === 'alert' && <Popover anchor={refs.alert} onClose={close} dark={dark} label="Aviso" width={268}>
      <p className="hce-create-group">Avisos de GitHub</p>
      {ALERTS.map(a => <button key={a.id} type="button" role="menuitem" tabIndex={-1} className="hce-create-item" data-alert={a.id} onClick={() => pick('alert', a.id)}>
        <span className="hce-create-icon" aria-hidden="true" style={{ color: a.color }}><Icon icon={Alert01Icon} size={16} /></span>
        <span className="hce-create-text"><b>{a.label}</b><small>{a.hint}</small></span>
      </button>)}
    </Popover>}
    {open === 'rules' && <Popover anchor={refs.rules} onClose={close} dark={dark} label="Controles de escritura" width={316}>
      <p className="hce-create-group">Controles de escritura</p>
      {WRITING_RULES.map(r => <button key={r.id} type="button" role="menuitemcheckbox" aria-checked={Boolean(rules[r.id])} tabIndex={-1} className="hce-create-item hce-md-rule" data-rule={r.id}
        onClick={() => onRules({ ...rules, [r.id]: !rules[r.id] })}>
        <span className="hce-md-rule-keys" aria-hidden="true"><kbd>{r.from}</kbd><span>→</span><kbd>{r.to}</kbd></span>
        <span className="hce-create-text"><b>{r.label}</b><small>{r.hint}</small></span>
        <span className="hce-switch" aria-hidden="true"><i /></span>
      </button>)}
      <p className="hce-md-rules-foot">Solo en Markdown y nunca dentro del código. <b>Ctrl+Z</b> justo después devuelve lo que tecleaste.</p>
    </Popover>}
  </div>;
}
