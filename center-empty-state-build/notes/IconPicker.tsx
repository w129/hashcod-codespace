// Selector de iconos de Notas, con las tres pestañas del de Notion: Emoji (todos los de Unicode ≤ 15.0, por grupos, con
// búsqueda en español e inglés, tono de piel, recientes y «Aleatorio»), Iconos (el set completo de Lucide en 10 colores, con
// búsqueda y recientes) y Subir (una imagen propia, reducida a 160 px). Los conjuntos pesan: se cargan aparte al abrir la pestaña.
// Estructura de pestañas, rejilla y barra de categorías adaptada de los selectores de Watermelon UI y Beautiful UI a los tokens hnt.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ICON_COLORS, type IconColor, loadLucide, LucideSvg, lucideIcon, parseIcon, useLucide, Glyph } from './glyph';
import {
  CatActivityIcon, CatFlagsIcon, CatFoodIcon, CatNatureIcon, CatObjectsIcon, CatPeopleIcon, CatSymbolsIcon, CatTravelIcon, ClockIcon,
  ImageUpIcon, SearchIcon, ShuffleIcon,
} from './icons';
import { compressIcon, ImageError } from './media';
import type { EmojiRow } from './iconSets/emoji';

type Tab = 'emoji' | 'icons' | 'upload';
const CAT_ICONS = [CatPeopleIcon, CatNatureIcon, CatFoodIcon, CatActivityIcon, CatTravelIcon, CatObjectsIcon, CatSymbolsIcon, CatFlagsIcon];
const TONE_LABEL = ['Predeterminado', 'Claro', 'Claro medio', 'Medio', 'Oscuro medio', 'Oscuro'];
const TONE_SAMPLE = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];
const COLOR_LABEL: Record<IconColor, string> = {
  default: 'Predeterminado', gray: 'Gris', brown: 'Marrón', orange: 'Naranja', yellow: 'Amarillo', green: 'Verde', blue: 'Azul', purple: 'Morado', pink: 'Rosa', red: 'Rojo',
};

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function readPref<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(key); return v === null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } }
function writePref(key: string, v: unknown): void { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* sin almacenamiento: no pasa nada */ } }
const RECENT_KEY = 'hashcod:notes:recent-icons';

/** Lo último elegido primero, sin repetir, hasta 24. */
export function pushRecent(list: readonly string[], value: string): string[] { return [value, ...list.filter(v => v !== value)].slice(0, 24); }

/** Emoji que coinciden con la búsqueda: nombre en español primero, luego palabras clave en español o inglés. */
export function searchEmoji(rows: readonly EmojiRow[], query: string): EmojiRow[] {
  const q = fold(query);
  if (!q) return rows.slice();
  const words = q.split(/\s+/);
  const scored: Array<[number, number, EmojiRow]> = [];
  rows.forEach((r, i) => {
    const name = fold(r[1]), keys = ` ${r[2]} `;
    if (!words.every(w => name.includes(w) || keys.includes(` ${w}`))) return;
    scored.push([name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2, i, r]);
  });
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

/** Iconos de Lucide que coinciden: por nombre, etiquetas en inglés o la traducción de la palabra en español. */
export function searchIcons(names: readonly string[], tags: Readonly<Record<string, string>>, esEn: Readonly<Record<string, string>>, query: string): string[] {
  const q = fold(query);
  if (!q) return names.slice();
  // la palabra en español se traduce (en orden de preferencia); cuenta más el nombre del icono que sus etiquetas
  const alts = (esEn[q] ?? '').split(' ').filter(Boolean);
  const scored: Array<[number, string]> = [];
  for (const n of names) {
    const t = ` ${tags[n] ?? ''} `, parts = n.split('-');
    let s = n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : t.includes(` ${q}`) ? 3 : 99;
    if (s === 99) {
      const i = alts.findIndex(a => parts.includes(a) || t.includes(` ${a} `));
      if (i >= 0) s = 4 + i * 3 + (parts[0] === alts[i] ? 0 : parts.includes(alts[i]) ? 1 : 2);
    }
    if (s < 99) scored.push([s, n]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length || (a[1] < b[1] ? -1 : 1)).map(x => x[1]);
}

const withTone = (r: EmojiRow, tone: number): string => (tone && r[4] ? r[4].split(' ')[tone - 1] || r[0] : r[0]);

export function IconPicker({ value, onPick, onRemove, title = 'Icono' }: { value?: string; onPick: (icon: string) => void; onRemove?: () => void; title?: string }) {
  const current = parseIcon(value);
  const [tab, setTab] = useState<Tab>(() => (current.kind === 'lucide' ? 'icons' : current.kind === 'image' ? 'upload' : 'emoji'));
  const [recent, setRecent] = useState<string[]>(() => readPref<string[]>(RECENT_KEY, []).filter(v => typeof v === 'string'));
  const pick = useCallback((icon: string) => {
    if (!icon.startsWith('data:')) { const next = pushRecent(recent, icon); setRecent(next); writePref(RECENT_KEY, next); }
    onPick(icon);
  }, [onPick, recent]);

  return (
    <div className="hnt-ipick">
      <div className="hnt-ipick-head">
        <div className="hnt-ipick-tabs" role="tablist" aria-label={title}>
          {([['emoji', 'Emoji'], ['icons', 'Iconos'], ['upload', 'Subir']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} id={`hnt-ipick-${id}`} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {onRemove ? <button type="button" className="hnt-chip" onClick={onRemove}><span>Quitar</span></button> : null}
      </div>
      <div className="hnt-ipick-body" role="tabpanel" aria-labelledby={`hnt-ipick-${tab}`}>
        {tab === 'emoji' ? <EmojiTab value={value} recent={recent.filter(r => parseIcon(r).kind === 'emoji')} onPick={pick} />
          : tab === 'icons' ? <IconsTab value={value} recent={recent.filter(r => parseIcon(r).kind === 'lucide')} onPick={pick} />
          : <UploadTab current={current.kind === 'image' ? value : undefined} onPick={pick} />}
      </div>
    </div>
  );
}

/** Nombre anterior del selector: mismas props. */
export const EmojiPicker = IconPicker;

// ---------------------------------------------------------------- estados compartidos

function Loading() {
  return <div className="hnt-ipick-grid is-loading" aria-busy="true" aria-label="Cargando">{Array.from({ length: 48 }, (_, i) => <span key={i} />)}</div>;
}
function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="hnt-ipick-empty" role="alert">
      <strong>No se pudieron cargar los {what}.</strong>
      <span>Revisa la conexión y vuelve a intentarlo.</span>
      <button type="button" className="hnt-btn" onClick={onRetry}><span>Reintentar</span></button>
    </div>
  );
}

function SearchRow({ value, onChange, placeholder, onEnter, children }: { value: string; onChange: (v: string) => void; placeholder: string; onEnter: () => void; children?: React.ReactNode }) {
  return (
    <div className="hnt-ipick-search">
      <label>
        <SearchIcon />
        <input autoFocus value={value} placeholder={placeholder} aria-label={placeholder} spellCheck={false}
          onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} />
      </label>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- Emoji

function EmojiTab({ value, recent, onPick }: { value?: string; recent: string[]; onPick: (e: string) => void }) {
  const [data, setData] = useState<typeof import('./iconSets/emoji') | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [tone, setTone] = useState<number>(() => { const t = readPref<number>('hashcod:notes:skin-tone', 0); return t >= 0 && t <= 5 ? t : 0; });
  const [tones, setTones] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { setFailed(false); import('./iconSets/emoji').then(setData, () => setFailed(true)); }, []);
  useEffect(load, [load]);

  const results = useMemo(() => (data && q.trim() ? searchEmoji(data.EMOJI, q) : null), [data, q]);
  const groups = useMemo(() => {
    if (!data) return [];
    const by: EmojiRow[][] = data.EMOJI_GROUPS.map(() => []);
    for (const r of data.EMOJI) by[r[3]]?.push(r);
    return by;
  }, [data]);
  const random = () => { if (data) { const r = data.EMOJI[Math.floor(Math.random() * data.EMOJI.length)]; onPick(withTone(r, tone)); } };
  const jump = (g: number) => scroller.current?.querySelector(`[data-group="${g}"]`)?.scrollIntoView({ block: 'start' });

  const cell = (e: string, name: string, key: string) => (
    <button key={key} type="button" className={e === value ? 'is-on' : ''} title={name} aria-label={name} onClick={() => onPick(e)}>{e}</button>
  );

  return (
    <>
      <SearchRow value={q} onChange={setQ} placeholder="Buscar emoji…" onEnter={() => { if (results?.[0]) onPick(withTone(results[0], tone)); }}>
        <button type="button" className="hnt-ipick-tool" onClick={random} disabled={!data} title="Aleatorio" aria-label="Emoji aleatorio"><ShuffleIcon /></button>
        <button type="button" className="hnt-ipick-tool is-emoji" onClick={() => setTones(t => !t)} aria-expanded={tones} title="Tono de piel" aria-label={`Tono de piel: ${TONE_LABEL[tone]}`}>{TONE_SAMPLE[tone]}</button>
      </SearchRow>
      {tones ? (
        <div className="hnt-ipick-tones" role="radiogroup" aria-label="Tono de piel">
          {TONE_SAMPLE.map((s, i) => (
            <button key={i} type="button" role="radio" aria-checked={tone === i} aria-label={TONE_LABEL[i]} title={TONE_LABEL[i]}
              onClick={() => { setTone(i); writePref('hashcod:notes:skin-tone', i); setTones(false); }}>{s}</button>
          ))}
        </div>
      ) : null}
      <div className="hnt-ipick-scroll" ref={scroller}>
        {failed ? <LoadError what="emoji" onRetry={load} /> : !data ? <Loading /> : results ? (
          results.length ? (
            <section><h4>Resultados</h4><div className="hnt-ipick-grid">{results.slice(0, 400).map(r => cell(withTone(r, tone), r[1], r[0]))}</div></section>
          ) : <div className="hnt-ipick-empty"><strong>Sin resultados</strong><span>Prueba con otra palabra, en español o en inglés.</span></div>
        ) : (
          <>
            {recent.length ? <section data-group="recent"><h4>Recientes</h4><div className="hnt-ipick-grid">{recent.map(e => cell(e, e, 'r' + e))}</div></section> : null}
            {groups.map((rows, g) => (
              <section key={g} data-group={g} className="hnt-ipick-section">
                <h4>{data.EMOJI_GROUPS[g]}</h4>
                <div className="hnt-ipick-grid">{rows.map(r => cell(withTone(r, tone), r[1], r[0]))}</div>
              </section>
            ))}
          </>
        )}
      </div>
      {data && !results ? (
        <nav className="hnt-ipick-cats" aria-label="Grupos de emoji">
          {recent.length ? <button type="button" title="Recientes" aria-label="Recientes" onClick={() => scroller.current?.querySelector('[data-group="recent"]')?.scrollIntoView({ block: 'start' })}><ClockIcon /></button> : null}
          {data.EMOJI_GROUPS.map((name, g) => { const I = CAT_ICONS[g]; return <button key={g} type="button" title={name} aria-label={name} onClick={() => jump(g)}><I /></button>; })}
        </nav>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- Iconos (Lucide)

const PAGE = 240;

function IconsTab({ value, recent, onPick }: { value?: string; recent: string[]; onPick: (icon: string) => void }) {
  const set = useLucide(true);
  const [failed, setFailed] = useState(false);
  const cur = parseIcon(value);
  const [color, setColor] = useState<IconColor>(() => {
    if (cur.kind === 'lucide') return cur.color;
    const c = readPref<string>('hashcod:notes:icon-color', 'default');
    return (ICON_COLORS as readonly string[]).includes(c) ? (c as IconColor) : 'default';
  });
  const [colors, setColors] = useState(false);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!set) void loadLucide().catch(() => setFailed(true)); }, [set]);
  const names = useMemo(() => (set ? Object.keys(set.LUCIDE_ALL) : []), [set]);
  const list = useMemo(() => (set ? searchIcons(names, set.LUCIDE_TAGS, set.ES_EN, q) : []), [set, names, q]);
  useEffect(() => setShown(PAGE), [q]);
  // Rejilla por tandas: se pintan 240 y llegan más al acercarse al final (2 293 iconos de golpe frenarían la ventanita).
  useEffect(() => {
    const el = more.current;
    if (!el) return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setShown(n => n + PAGE); }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [list, shown]);
  const choose = (name: string) => { writePref('hashcod:notes:icon-color', color); onPick(lucideIcon(name, color)); };
  const random = () => { if (names.length) choose(names[Math.floor(Math.random() * names.length)]); };

  const cell = (name: string, c: IconColor, key: string, isRecent = false) => {
    const nodes = set?.LUCIDE_ALL[name];
    const v = lucideIcon(name, c);
    return nodes ? (
      <button key={key} type="button" className={`hnt-ic-${c} ${v === value ? 'is-on' : ''}`} title={name} aria-label={name} onClick={() => (isRecent ? onPick(v) : choose(name))}>
        <LucideSvg nodes={nodes} />
      </button>
    ) : null;
  };

  return (
    <>
      <SearchRow value={q} onChange={setQ} placeholder="Buscar icono (español o inglés)…" onEnter={() => { if (list[0]) choose(list[0]); }}>
        <button type="button" className="hnt-ipick-tool" onClick={random} disabled={!set} title="Aleatorio" aria-label="Icono aleatorio"><ShuffleIcon /></button>
        <button type="button" className="hnt-ipick-tool" onClick={() => setColors(o => !o)} aria-expanded={colors} title="Color" aria-label={`Color: ${COLOR_LABEL[color]}`}>
          <span className={`hnt-ipick-dot hnt-ic-${color}`} aria-hidden="true" />
        </button>
      </SearchRow>
      {colors ? (
        <div className="hnt-ipick-colors" role="radiogroup" aria-label="Color del icono">
          {ICON_COLORS.map(c => (
            <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={COLOR_LABEL[c]} title={COLOR_LABEL[c]}
              onClick={() => { setColor(c); writePref('hashcod:notes:icon-color', c); setColors(false); }}><span className={`hnt-ipick-dot hnt-ic-${c}`} /></button>
          ))}
        </div>
      ) : null}
      <div className="hnt-ipick-scroll">
        {failed && !set ? <LoadError what="iconos" onRetry={() => { setFailed(false); void loadLucide().catch(() => setFailed(true)); }} /> : !set ? <Loading /> : (
          <>
            {!q && recent.length ? (
              <section><h4>Recientes</h4><div className="hnt-ipick-grid is-icons">{recent.map(r => { const p = parseIcon(r); return p.kind === 'lucide' ? cell(p.name, p.color, 'r' + r, true) : null; })}</div></section>
            ) : null}
            {list.length ? (
              <section>
                <h4>{q ? `Resultados (${list.length})` : `Todos los iconos (${list.length})`}</h4>
                <div className="hnt-ipick-grid is-icons">{list.slice(0, shown).map(n => cell(n, color, n))}</div>
                {shown < list.length ? <div ref={more} className="hnt-ipick-more" aria-hidden="true" /> : null}
              </section>
            ) : <div className="hnt-ipick-empty"><strong>Sin resultados</strong><span>Prueba con otra palabra, en español o en inglés.</span></div>}
          </>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Subir

function UploadTab({ current, onPick }: { current?: string; onPick: (icon: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try { onPick(await compressIcon(file)); } catch (e) { setError(e instanceof ImageError ? e.message : 'No se pudo preparar la imagen.'); } finally { setBusy(false); }
  };
  return (
    <div className={`hnt-ipick-upload ${over ? 'is-over' : ''}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
      {current ? <Glyph icon={current} className="hnt-ipick-preview" /> : <span className="hnt-ipick-upload-icon" aria-hidden="true"><ImageUpIcon /></span>}
      <button type="button" className="hnt-btn hnt-btn--primary" disabled={busy} onClick={() => input.current?.click()}>
        <span>{busy ? 'Preparando…' : current ? 'Cambiar imagen' : 'Subir una imagen'}</span>
      </button>
      <p>o suéltala aquí. PNG, JPG, WebP o GIF; se recorta en cuadrado, se reduce a 160 px y se guarda cifrada con la nota.</p>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
    </div>
  );
}
