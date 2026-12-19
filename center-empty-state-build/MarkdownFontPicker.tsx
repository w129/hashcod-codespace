import React, { useEffect, useMemo, useState } from 'react';
import { Type } from 'lucide-react';
import fonts from './markdown-fonts.json';
import { DEFAULT_MARKDOWN_FONT, MARKDOWN_SCALES, loadMarkdownFont, readMarkdownAppearance } from './markdown-font-loader.js';
import './markdown-font-picker.css';

const fontIds = new Set(fonts.map(font => font.id));
const fontMap = new Map(fonts.map(font => [font.id, font]));
const scaleNames = { sm: 'Pequeño · 14', base: 'Normal · 16', lg: 'Grande · 18', xl: 'Amplio · 20', '2xl': 'Máximo · 24' };
export default function MarkdownFontPicker({ disabled, ownerId, onChange }) {
  const [preferences, setPreferences] = useState({ ownerId: null, fontId: 'default', scale: 'base' });
  const [query, setQuery] = useState(''), [loaded, setLoaded] = useState(null), [working, setWorking] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const fontId = preferences.ownerId === ownerId ? preferences.fontId : 'default';
  const scale = preferences.ownerId === ownerId ? preferences.scale : 'base';
  useEffect(() => {
    let storage; try { storage = window.localStorage; } catch {}
    setPreferences(readMarkdownAppearance(storage, ownerId, fontIds)); setQuery(''); setError('');
  }, [ownerId]);
  useEffect(() => {
    if (!ownerId || preferences.ownerId !== ownerId) return;
    try { localStorage.setItem(`hashcod-markdown-appearance-v1-${ownerId}`, JSON.stringify({ fontId, scale })); } catch {}
  }, [ownerId, preferences, fontId, scale]);
  useEffect(() => {
    let active = true; setError(''); setWorking(false);
    if (!ownerId || fontId === 'default') { setLoaded(null); return; }
    setWorking(true);
    loadMarkdownFont(fontMap.get(fontId)).then(family => { if (active) setLoaded({ ownerId, fontId, family }); }).catch(() => { if (active) { setLoaded(null); setError('No se pudo cargar la tipografía. Puedes reintentar o elegir otra.'); } }).finally(() => { if (active) setWorking(false); });
    return () => { active = false; };
  }, [fontId, ownerId, retry]);
  const family = loaded?.ownerId === ownerId && loaded?.fontId === fontId ? loaded.family : DEFAULT_MARKDOWN_FONT;
  useEffect(() => { onChange({ family, scale }); }, [family, scale, onChange]);
  const filtered = useMemo(() => fonts.filter(font => font.family.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [query]);
  const selected = fontMap.get(fontId);
  function change(field, value) { setPreferences(current => ({ ...current, ownerId, [field]: value })); }
  return <section className="hmdf-root" aria-label="Tipografía del editor">
    <div className="hmdf-controls"><span className="hmdf-label"><Type size={15} />Tipografía</span>
      <input type="search" aria-label="Buscar tipografía" placeholder="Buscar entre 1000 familias…" value={query} maxLength={100} disabled={disabled} onChange={event => setQuery(event.target.value)} />
      <select aria-label="Familia tipográfica" value={fontId} disabled={disabled} onChange={event => change('fontId', event.target.value)}><option value="default">Sistema · Predeterminada</option>{selected && !filtered.some(font => font.id === fontId) && <option value={selected.id}>{selected.family} · Actual</option>}{filtered.map(font => <option value={font.id} key={font.id}>{font.family}</option>)}</select>
      <select aria-label="Tamaño de lectura" value={scale} disabled={disabled} onChange={event => change('scale', event.target.value)}>{MARKDOWN_SCALES.map(value => <option value={value} key={value}>{scaleNames[value]}</option>)}</select>
    </div>
    <p className="hmdf-note" role="status">{working ? 'Cargando tipografía…' : `${fonts.length} familias reales · ${filtered.length} coincidencias · Solo se carga la elegida.`} La apariencia se aplica al editor y a la vista previa; los bloques de código conservan su fuente monoespaciada. El archivo .md conserva su texto. <a href="/components/markdown/font-licenses.css" download="licencias-tipografias.css">Licencias de las fuentes</a></p>
    {error && <p className="hmdf-error" role="alert">{error} <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Reintentar fuente</button></p>}
  </section>;
}
