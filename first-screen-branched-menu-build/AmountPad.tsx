// «Tu límite»: bajo Horas pico, cuánto quiere gastar la cuenta en RaaS este mes. Se escribe con el teclado y se guarda con el botón de
// abajo; es un tope real (platform-raas-lib.php raasBudgetAllows: el servidor no cobra lo que lo pasaría y lib/budget-gate.js no abre la
// herramienta). La cara de arriba se cambia con un toque: la original del componente o una de mujer del mismo estilo (lib/notionists-faces.js).
//
// Adaptado de «Amount Pad» de Kokonut UI (@dorianbaffier, kokonutui.com, github.com/kokonut-labs/kokonutui, licencia MIT): typeKey
// (punto decimal, 7 cifras enteras, dos centavos, el cero inicial se reemplaza), layout (comas cada tres cifras con clave por dígito y
// ceros fantasma para los centavos), el ajuste del importe a una línea, la sacudida al rechazar, los importes de un toque y el botón que
// confirma. Aquí sin Tailwind, lucide ni motion: los tokens de la pantalla principal (amount-pad.css), animaciones en CSS, textos en español
// y «Guardar» en lugar de «Send». Las caras son locales: nunca se pide nada a api.dicebear.com.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FACES, FACE_LABEL } from './lib/notionists-faces';
import { installBudgetGate, setBudgetState, usd } from './lib/budget-gate';
import './amount-pad.css';

const MAX_WHOLE_DIGITS = 7;
const DIGIT = /^\d$/;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];
const KEY_LABELS = { back: 'Borrar', '.': 'Punto decimal' };
const PRESETS = [10, 25, 50];
const API = '/api/platform-raas';

const toNumber = chars => Number.parseFloat(chars.map(c => c.char).join('') || '0');
const money = value => `US$${value.toLocaleString('en-US', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Lo que hace teclear `key`: los caracteres nuevos, o null si no cabe (Kokonut UI). */
function typeKey(chars, key, make) {
  const point = chars.findIndex(c => c.char === '.');
  if (key === '.') {
    if (point !== -1) return null;
    return chars.length === 0 ? [make('0'), make('.')] : [...chars, make('.')];
  }
  const centsFull = point !== -1 && chars.length - point > 2;
  const wholeFull = point === -1 && chars.length >= MAX_WHOLE_DIGITS;
  if (centsFull || wholeFull) return null;
  return chars.length === 1 && chars[0].char === '0' ? [make(key)] : [...chars, make(key)];
}

/** Los caracteres como importe: comas cada tres cifras y ceros tenues para los centavos que faltan (Kokonut UI). */
function layout(chars) {
  const point = chars.findIndex(c => c.char === '.');
  const whole = point === -1 ? chars : chars.slice(0, point);
  const glyphs = [];
  whole.forEach((c, index) => {
    const fromRight = whole.length - index;
    if (index > 0 && fromRight % 3 === 0) glyphs.push({ key: `comma-${c.id}`, char: ',', kind: 'sep' });
    glyphs.push({ key: `d-${c.id}`, char: c.char, kind: 'digit' });
  });
  if (point !== -1) {
    const cents = chars.slice(point + 1);
    glyphs.push({ key: `d-${chars[point].id}`, char: '.', kind: 'sep' });
    for (const c of cents) glyphs.push({ key: `d-${c.id}`, char: c.char, kind: 'digit' });
    for (let i = cents.length; i < 2; i++) glyphs.push({ key: `ghost-${i}`, char: '0', kind: 'ghost' });
  }
  return glyphs;
}

async function call(body?: any) {
  const response = await fetch(API, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar. Inténtalo de nuevo.');
  return data;
}

const BackIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10 5h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-7-7z" /><path d="m15 10-4 4M11 10l4 4" /></svg>;
const SaveIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 19V5M5 12l7-7 7 7" /></svg>;
const CheckIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5" /></svg>;

export default function AmountPad() {
  const [chars, setChars] = useState([]);
  const [capped, setCapped] = useState(false);
  const [saved, setSaved] = useState(null);       // el importe recién guardado (el botón en verde un momento)
  const [budget, setBudget] = useState(null);     // {limit, avatar, spent, left, max} del servidor
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [fit, setFit] = useState(1);
  const nextId = useRef(1);
  const frameRef = useRef(null), amountRef = useRef(null), capTimer = useRef(0), savedTimer = useRef(0);

  const value = toNumber(chars);
  const empty = chars.length === 0;
  const max = budget?.max ?? 9999999.99;

  const apply = useCallback(data => {
    setBudgetState(data); setBudget(data.budget || null); setStatus('ready');
    // la tarjeta de gasto de la barra lateral (SideNav.jsx) se pone al día sin volver a pedirlo
    try { window.dispatchEvent(new CustomEvent('hashcod:budget-state', { detail: data })); } catch { /* navegador viejo */ }
  }, []);
  const load = useCallback(() => call().then(apply).catch(() => setStatus(s => (s === 'ready' ? s : 'error'))), [apply]);
  useEffect(() => {
    installBudgetGate();
    load();
    // cada uso cobrado (center-empty-state raas-client.js) cambia lo gastado: se vuelve a leer
    const again = () => load();
    window.addEventListener('hashcod:raas-recorded', again);
    window.addEventListener('hashcod:budget-blocked', again);
    return () => { window.removeEventListener('hashcod:raas-recorded', again); window.removeEventListener('hashcod:budget-blocked', again); clearTimeout(capTimer.current); clearTimeout(savedTimer.current); };
  }, [load]);

  // el importe se encoge para caber en una línea y vuelve a crecer al borrar (Kokonut UI)
  useLayoutEffect(() => {
    const frame = frameRef.current, amount = amountRef.current;
    if (!frame || !amount) return undefined;
    const measure = () => setFit(Math.min(1, frame.clientWidth / Math.max(1, amount.scrollWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame); observer.observe(amount);
    return () => observer.disconnect();
  }, [status]);

  const refuse = showCap => {
    if (showCap) { setCapped(true); clearTimeout(capTimer.current); capTimer.current = setTimeout(() => setCapped(false), 1800); }
    setShake(n => n + 1);
  };
  const make = char => ({ id: nextId.current++, char });
  const clearSaved = () => { clearTimeout(savedTimer.current); setSaved(null); setError(''); };

  const press = key => {
    clearSaved();
    if (key === 'back') { setChars(c => c.slice(0, -1)); setCapped(false); return; }
    const next = typeKey(chars, key, make);
    if (!next) refuse(false);
    else if (toNumber(next) > max) refuse(true);
    else setChars(next);
  };
  const preset = amount => { clearSaved(); setCapped(false); setChars([...String(Math.min(amount, max))].map(make)); };

  const save = async () => {
    if (saved !== null || busy) return;
    if (empty || !(value > 0)) { refuse(false); return; }
    setBusy(true); setError('');
    try {
      apply(await call({ budget: Math.round(value * 100) / 100 }));
      setSaved(value);
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => { setChars([]); setSaved(null); }, 1600);
    } catch (e) { setError(e.message); refuse(false); } finally { setBusy(false); }
  };
  const removeLimit = async () => {
    setBusy(true); setError('');
    try { apply(await call({ budget: null })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const avatar = budget?.avatar === 'mujer' ? 'mujer' : 'original';
  const nextFace = avatar === 'mujer' ? 'original' : 'mujer';
  const swapFace = async () => {
    // cambia al momento; si no se guarda, vuelve
    setBudget(b => ({ ...(b || {}), avatar: nextFace }));
    try { apply(await call({ avatar: nextFace })); } catch (e) { setBudget(b => ({ ...(b || {}), avatar })); setError(e.message); }
  };

  const onKeyDown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    let key = null;
    if (DIGIT.test(event.key) || event.key === '.') key = event.key;
    else if (event.key === ',') key = '.';
    else if (event.key === 'Backspace') key = 'back';
    // Enter no se toca: sobre una tecla o sobre Guardar ya la pulsa
    if (key) { event.preventDefault(); press(key); }
  };

  const glyphs = layout(chars);
  const limit = budget?.limit ?? null;
  let note = status === 'error' ? 'No se pudo leer tu límite. Puedes guardarlo igual.' : status === 'loading' ? 'Leyendo tu límite…'
    : limit === null ? `Sin límite · este mes llevas ${usd(budget?.spent)}` : `Llevas ${usd(budget.spent)} de ${usd(limit)} · quedan ${usd(budget.left)}`;
  let tone = limit !== null && budget?.left === 0 ? 'bad' : 'muted';
  if (capped) { note = `Hasta ${usd(max)} al mes`; tone = 'bad'; }
  if (error) { note = error; tone = 'bad'; }
  const buttonState = saved !== null ? 'saved' : empty ? 'empty' : 'ready';

  return (
    // escribir en cualquier parte del teclado va al importe; las teclas son botones
    <section id="d5FirstScreenBudget" className="v-calendar-example v-pad" aria-label="Tu límite de gasto" onKeyDown={onKeyDown}>
      <span className="v-calendar-example__eyebrow">Tu límite</span>
      <div className="v-pad__card" data-state={status}>
        <div className="v-pad__head">
          <button type="button" className="v-pad__face" onClick={swapFace} disabled={status === 'loading'} data-face={avatar}
            aria-label={`Cambiar a ${FACE_LABEL[nextFace]}`} title={`Cambiar a ${FACE_LABEL[nextFace]}`} data-testid="pad-face">
            <span className="v-pad__face-art" aria-hidden="true" dangerouslySetInnerHTML={{ __html: FACES[avatar] }} />
          </button>
          <div className="v-pad__who">
            <p>Gasto RaaS del mes</p>
            <strong>{limit === null ? 'Sin límite' : `Límite ${usd(limit)}`}</strong>
          </div>
        </div>

        <div className="v-pad__frame" ref={frameRef}>
          <output className="v-pad__sr" aria-live="polite">{money(value)}</output>
          <div className="v-pad__amount" data-shake={shake ? (shake % 2 ? 'a' : 'b') : undefined} ref={amountRef} aria-hidden="true" style={{ '--fit': fit } as React.CSSProperties} data-testid="pad-amount">
            <span className="v-pad__currency" data-empty={empty ? 'true' : undefined}>US$</span>
            {empty && <span className="v-pad__ghost">0</span>}
            {glyphs.map(g => <span key={g.key} className="v-pad__glyph" data-kind={g.kind}>{g.char}</span>)}
          </div>
        </div>

        <p className="v-pad__note" data-tone={tone} role={tone === 'bad' ? 'alert' : undefined} data-testid="pad-note">{note}</p>

        <div className="v-pad__presets">
          {PRESETS.map(amount => <button key={amount} type="button" onClick={() => preset(amount)}>{money(amount)}</button>)}
        </div>

        <div className="v-pad__keys">
          {KEYS.map(key => <button key={key} type="button" aria-label={KEY_LABELS[key] ?? key} onClick={() => press(key)}>{key === 'back' ? <BackIcon /> : key}</button>)}
        </div>

        <button type="button" className="v-pad__save" data-state={buttonState} aria-disabled={empty || busy} onClick={save} data-testid="pad-save">
          <span key={buttonState} className="v-pad__save-label">
            {saved !== null ? <><CheckIcon />Guardado {money(saved)}</> : busy ? 'Guardando…' : empty ? <><SaveIcon />Escribe una cantidad</> : <><SaveIcon />Guardar {money(value)}</>}
          </span>
        </button>
        {limit !== null && <button type="button" className="v-pad__remove" onClick={removeLimit} disabled={busy} data-testid="pad-remove">Quitar el límite</button>}
      </div>
    </section>
  );
}
