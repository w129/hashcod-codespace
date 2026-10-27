import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, ChevronDown, ChevronLeft, ChevronRight, Sigma } from 'lucide-react';
import { MathFormula } from './MarkdownMath.jsx';
import { importMathML, exportMathML } from './wiris-mathml.js';
import { evaluateFormula, FORMULA_FUNCTIONS } from './formula-client.js';
import symbols from './math-symbols.json';
import './math-symbols.css';
import './markdown-math-tools.css';

const TEMPLATES = [
  ['Fracción', '\\frac{a}{b}'], ['Raíz', '\\sqrt{x}'], ['Sumatoria', '\\sum_{i=1}^{n} x_i'],
  ['Integral', '\\int_a^b f(x)\\,dx'], ['Matriz', '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}'],
  ['Límite', '\\lim_{x\\to 0}\\frac{\\sin x}{x}'], ['Cuadrática', '\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}'],
];
const categories = [...new Set(symbols.map(symbol => symbol.category))];
const searchKey = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const size = value => new TextEncoder().encode(value).length;
export default function MarkdownMathTools({ disabled, ready, documentKey, onInsert }) {
  const [expanded, setExpanded] = useState(false), [tab, setTab] = useState('formula');
  const [latex, setLatex] = useState(''), [display, setDisplay] = useState(true), [xml, setXml] = useState('');
  const [query, setQuery] = useState(''), [category, setCategory] = useState(''), [page, setPage] = useState(0), [target, setTarget] = useState('document');
  const [expression, setExpression] = useState('SUM(1, 2, 3)'), [working, setWorking] = useState(false), [result, setResult] = useState(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const formulaInput = useRef(null), controller = useRef(null), epoch = useRef(0), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current++; controller.current?.abort(); }; }, []);
  useEffect(() => { epoch.current++; controller.current?.abort(); controller.current = null; setLatex(''); setXml(''); setExpression('SUM(1, 2, 3)'); setResult(null); setWorking(false); setQuery(''); setCategory(''); setPage(0); setTarget('document'); setError(''); setNotice(''); }, [documentKey, ready]);
  useEffect(() => { setPage(0); }, [query, category]);
  const filtered = useMemo(() => { const needle = searchKey(query.trim()); return symbols.filter(symbol => (!category || category === symbol.category) && (!needle || searchKey([symbol.char, symbol.codepoint, symbol.name, symbol.category, ...(symbol.keywords || [])].join(' ')).includes(needle))); }, [query, category]);
  const pages = Math.max(1, Math.ceil(filtered.length / 80)), currentPage = Math.min(page, pages - 1);
  const visible = filtered.slice(currentPage * 80, (currentPage + 1) * 80);
  function editFormula(value) { if (value.length > 4096 || size(value) > 8192) { setError('La fórmula admite hasta 4096 caracteres y 8 KB.'); return false; } setLatex(value); setError(''); setNotice(''); return true; }
  function insertIntoFormula(value) {
    const field = formulaInput.current;
    const start = field?.selectionStart ?? latex.length, end = field?.selectionEnd ?? latex.length;
    const next = latex.slice(0, start) + value + latex.slice(end);
    if (next.length > 4096 || size(next) > 8192) { setError('La fórmula supera su límite.'); return; }
    editFormula(next); setTab('formula');
    requestAnimationFrame(() => { formulaInput.current?.focus(); formulaInput.current?.setSelectionRange(start + value.length, start + value.length); });
  }
  function insertFormula() {
    if (disabled || !latex.trim()) return;
    setNotice('');
    try { const value = display ? latex.trim() : latex.trim().replace(/\r?\n/g, ' '); exportMathML(value); if (onInsert(display ? `\n\n$$\n${value}\n$$\n\n` : `$${value}$`) !== true) return; setError(''); setNotice('Fórmula insertada en el borrador. Pulsa Guardar para conservarla.'); }
    catch (cause) { setError(cause.message || 'Revisa la fórmula antes de insertarla.'); }
  }
  function importXml() { setNotice(''); try { if (!editFormula(importMathML(xml))) return; setTab('formula'); setNotice('Fórmula MathML importada. Revisa su vista previa.'); } catch (cause) { setError(cause.message || 'El MathML no contiene una anotación LaTeX compatible.'); } }
  function downloadMathML() {
    try { const value = exportMathML(latex); const url = URL.createObjectURL(new Blob([value], { type: 'application/mathml+xml;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = 'formula.mathml'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch (cause) { setError(cause.message || 'No se pudo exportar la fórmula.'); }
  }
  async function calculate() {
    if (disabled || controller.current) return;
    const version = epoch.current, snapshot = expression, abort = new AbortController(); controller.current = abort;
    setWorking(true); setError(''); setResult(null);
    try { const data = await evaluateFormula(snapshot, { signal: abort.signal }); if (alive.current && epoch.current === version) setResult({ value: data.result, source: snapshot }); }
    catch (cause) { if (alive.current && epoch.current === version && cause.name !== 'AbortError') setError(cause.message || 'No se pudo calcular la expresión.'); }
    finally { if (controller.current === abort) { controller.current = null; if (alive.current) setWorking(false); } }
  }
  return <section className="hmdm-root" aria-label="Herramientas matemáticas">
    <button type="button" className="hmdm-toggle" disabled={disabled} aria-expanded={expanded} aria-controls="hmdm-panel" onClick={() => setExpanded(value => !value)}><Sigma size={16} /><strong>Fórmulas y símbolos</strong><span>2000 caracteres</span><ChevronDown size={14} /></button>
    {expanded && <div className="hmdm-panel" id="hmdm-panel">
      <div className="hmdm-tabs" role="group" aria-label="Herramienta matemática">{[['formula', 'Escribir fórmula'], ['symbols', '2000 símbolos'], ['calculator', 'Calcular']].map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => { setTab(id); setError(''); setNotice(''); }}>{label}</button>)}</div>
      {tab === 'formula' && <><div className="hmdm-templates">{TEMPLATES.map(([label, value]) => <button type="button" key={label} disabled={disabled} onClick={() => insertIntoFormula(value)}>{label}</button>)}</div><label className="hmdm-field">Fórmula LaTeX<textarea ref={formulaInput} aria-label="Fórmula LaTeX" value={latex} maxLength={4096} disabled={disabled} spellCheck={false} placeholder={'\\frac{a}{b} + \\sqrt{x}'} onChange={event => editFormula(event.target.value)} /></label><p className="hmdm-note">Escribe sin delimitadores. Puedes escribir directamente $…$ o $$…$$ en Markdown; usa {'\\$'} para dinero literal.</p><div className="hmdm-preview" aria-label="Vista previa de fórmula">{latex.trim() ? <MathFormula value={latex} displayMode={display} /> : <span>La fórmula aparecerá aquí.</span>}</div><div className="hmdm-actions"><label><input type="checkbox" checked={display} disabled={disabled} onChange={event => setDisplay(event.target.checked)} />En bloque</label><button type="button" className="hmd-primary" disabled={disabled || !latex.trim()} onClick={insertFormula}>Insertar fórmula</button><button type="button" disabled={disabled || !latex.trim()} onClick={downloadMathML}>Exportar MathML</button></div><details className="hmdm-import"><summary>Importar MathML de MathType/WIRIS</summary><p className="hmdm-note">Pega MathML con anotación LaTeX. Se procesa localmente.</p><textarea aria-label="MathML para importar" value={xml} maxLength={32768} disabled={disabled} onChange={event => setXml(event.target.value)} /><button type="button" disabled={disabled || !xml.trim()} onClick={importXml}>Importar MathML</button></details></>}
      {tab === 'symbols' && <><div className="hmdm-filters"><input type="search" aria-label="Buscar símbolo matemático" placeholder="Buscar nombre, símbolo o U+…" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} disabled={disabled} /><select aria-label="Categoría matemática" value={category} onChange={event => setCategory(event.target.value)} disabled={disabled}><option value="">Todas las categorías</option>{categories.map(value => <option key={value} value={value}>{value}</option>)}</select><select aria-label="Destino del símbolo" value={target} onChange={event => setTarget(event.target.value)} disabled={disabled}><option value="document">Insertar en Markdown</option><option value="formula">Añadir a fórmula</option></select></div><p className="hmdm-note">{filtered.length} de {symbols.length} caracteres únicos. Busca por nombre Unicode, categoría o código. Los símbolos se insertan como texto; la opción de fórmula usa su comando LaTeX cuando está disponible.</p><div className="hmdm-symbols" aria-label="Catálogo matemático">{visible.map(symbol => <button type="button" key={symbol.id} disabled={disabled} title={`${symbol.name} · ${symbol.codepoint}`} aria-label={`Insertar ${symbol.char} · ${symbol.name} · ${symbol.codepoint}`} onClick={() => target === 'formula' ? insertIntoFormula(symbol.latex || symbol.char) : onInsert(symbol.char)}><span>{symbol.char}</span><small>{symbol.codepoint}</small></button>)}</div>{filtered.length === 0 && <p role="status">No hay símbolos con esa búsqueda.</p>}<div className="hmdm-pages"><button type="button" aria-label="Símbolos anteriores" disabled={currentPage === 0} onClick={() => setPage(value => value - 1)}><ChevronLeft size={14} /></button><span>Página {currentPage + 1} de {pages}</span><button type="button" aria-label="Símbolos siguientes" disabled={currentPage + 1 >= pages} onClick={() => setPage(value => value + 1)}><ChevronRight size={14} /></button></div></>}
      {tab === 'calculator' && <><p className="hmdm-note">Cálculo numérico local con Formula.js. No es un sistema de álgebra simbólica ni una hoja de cálculo con referencias de celdas.</p><select aria-label="Ejemplo de función matemática" defaultValue="" disabled={disabled || working} onChange={event => { const item = FORMULA_FUNCTIONS.find(fn => fn.id === event.target.value); if (item) setExpression(item.example); }}><option value="">Elegir función de ejemplo…</option>{FORMULA_FUNCTIONS.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select><label className="hmdm-field">Expresión para calcular<textarea aria-label="Expresión para calcular" value={expression} maxLength={4096} spellCheck={false} disabled={disabled || working} onChange={event => setExpression(event.target.value)} /></label><div className="hmdm-actions"><button type="button" className="hmd-primary" disabled={disabled || working || !expression.trim()} onClick={calculate}><Calculator size={14} />{working ? 'Calculando…' : 'Calcular expresión'}</button>{working && <button type="button" onClick={() => controller.current?.abort()}>Cancelar</button>}</div>{result && <div className="hmdm-result"><output aria-label="Resultado del cálculo">{String(result.value)}</output><button type="button" disabled={disabled || result.source !== expression} onClick={() => onInsert(String(result.value))}>Insertar resultado</button>{result.source !== expression && <p className="hmdm-note">La expresión cambió. Vuelve a calcular.</p>}</div>}</>}
      {error && <p className="hmdm-error" role="alert">{error}</p>}{notice && <p className="hmdm-note" role="status">{notice}</p>}
    </div>}
  </section>;
}
