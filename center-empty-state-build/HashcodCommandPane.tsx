import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ChevronRight, CornerDownLeft, LoaderCircle, Play, Square, Terminal, Trash2 } from 'lucide-react';
import { COMMAND_EXAMPLES, COMMANDS, MAX_COMMAND_SOURCE_LENGTH, completeHashcodCommand, executeHashcodCommand, parseHashcodCommand, readHashcodCommandOwner } from './hashcod-command';
import './hashcod-command.css';
import CommandWorkspacePanel from './CommandWorkspacePanel';
import useCommandAgent from './useCommandAgent';
import FileTextViewer, { FileReview } from './FileTextViewer';
import { getFiles, subscribeFiles } from './file-command-store.js';

const text = (value, max = 1000) => String(value ?? '').slice(0, max);

export default function HashcodCommandPane({ onNavigate, onCodeImport, onWorkspaceRestore, draftNotice }) {
  const id = useId(), input = useRef(null), alive = useRef(false), running = useRef<any>(null), nextId = useRef(0);
  const owner = useRef(undefined), identitySequence = useRef(0), identityRequests = useRef(new Set<AbortController>());
  const [source, setSource] = useState(''), [busy, setBusy] = useState(false), [suggesting, setSuggesting] = useState(false);
  const [selected, setSelected] = useState(0), [history, setHistory] = useState([]), [cursor, setCursor] = useState(-1);
  const [identityNotice, setIdentityNotice] = useState('');
  const [importLanguages, setImportLanguages] = useState({});
  const [importLanguage, setImportLanguage] = useState(''), [inputError, setInputError] = useState('');
  const [codeAccess, setCodeAccess] = useState(false);
  const [autoRun, setAutoRun] = useState(0);
  const vaultFiles = useSyncExternalStore(subscribeFiles, getFiles, getFiles);
  const blockMode = /^\s*(?:con\.dat|st-net)\b/i.test(source);
  const parsed = useMemo(() => {
    if (!source.trim()) return { ast: null, error: '' };
    try { return { ast: parseHashcodCommand(source), error: '' }; }
    catch (error) { return { ast: null, error: text(error.message, 300) }; }
  }, [source]);
  const suggestions = useMemo(() => completeHashcodCommand(source, vaultFiles.map(file => file.name)).slice(0, 6), [source, vaultFiles]);
  const optionsOpen = !blockMode && Boolean(source.trim()) && suggesting && suggestions.length > 0 && !busy;
  const active = Math.min(selected, Math.max(0, suggestions.length - 1));
  const definition = parsed.ast && COMMANDS.find(command => command.id === parsed.ast.id);
  const importArgs = parsed.ast?.id === 'import' ? parsed.ast.args : null;
  const batchArgs = parsed.ast?.id === 'stnet' ? parsed.ast.args : null;
  const batchTargets = batchArgs?.items.map((item, index) => importLanguages[index] || item.language);
  const batchReady = !batchArgs || batchArgs.items.every((item, index) => item.candidates.some(candidate => candidate.id === batchTargets[index])) && new Set(batchTargets).size === batchTargets.length;
  const requiresLanguage = Boolean(importArgs && !importArgs.language);
  const canExecute = Boolean(parsed.ast && !inputError && batchReady && (!requiresLanguage || importArgs.candidates.some(item => item.id === importLanguage)));
  useCommandAgent({ source, language: importLanguage, languages: importLanguages, canExecute, history, codeAccess, setCodeAccess, change, execute, cancel, getRunning: () => running.current });

  function discardIdentity(message) {
    running.current?.controller.abort(); running.current = null;
    setBusy(false); setHistory([]); setSource(''); setCursor(-1); setSuggesting(false); setImportLanguage(''); setImportLanguages({}); setInputError(''); setIdentityNotice(message);
    setCodeAccess(false);
  }

  async function verifyIdentity() {
    const sequence = ++identitySequence.current, controller = new AbortController();
    identityRequests.current.add(controller);
    let next = null, verified = false;
    try { next = await readHashcodCommandOwner({ signal: controller.signal }); verified = true; }
    catch { if (controller.signal.aborted) return; }
    finally { identityRequests.current.delete(controller); }
    if (!alive.current || sequence !== identitySequence.current) return;
    if (owner.current !== undefined && (next !== owner.current || !verified)) {
      discardIdentity(verified ? 'La cuenta cambió. Se limpió el historial de esta ventana.' : 'No se pudo verificar la sesión. Se limpió el historial privado.');
    }
    owner.current = next;
  }

  useEffect(() => {
    alive.current = true; void verifyIdentity();
    const focus = () => { void verifyIdentity(); };
    window.addEventListener('focus', focus);
    const timer = setInterval(focus, 30000);
    return () => {
      alive.current = false; identitySequence.current++; clearInterval(timer); window.removeEventListener('focus', focus);
      running.current?.controller.abort(); running.current = null;
      for (const controller of identityRequests.current) controller.abort(); identityRequests.current.clear();
    };
  }, []);

  // Las fichas de archivo («Ver en la consola», FileCommandCards.jsx) escriben su comando aquí y lo ejecutan.
  useEffect(() => {
    const onRun = event => { const value = event.detail?.source; if (typeof value !== 'string' || running.current) return; change(value, false); setAutoRun(n => n + 1); };
    window.addEventListener('hashcod:command-run', onRun);
    return () => window.removeEventListener('hashcod:command-run', onRun);
  }, []);
  useEffect(() => { if (autoRun && canExecute && !running.current) void execute(); }, [autoRun]); // eslint-disable-line react-hooks/exhaustive-deps

  function change(value, suggest = true) {
    if (value.length > MAX_COMMAND_SOURCE_LENGTH) { setInputError('El código supera el límite permitido. No se pegó ni se recortó el contenido.'); return; }
    setSource(value); setInputError(''); setImportLanguage(''); setImportLanguages({}); setSelected(0); setSuggesting(suggest); setCursor(-1);
  }
  function paste(event) {
    const value = event.clipboardData?.getData('text/plain');
    if (typeof value !== 'string') return;
    const start = event.currentTarget.selectionStart, end = event.currentTarget.selectionEnd;
    const next = source.slice(0, start) + value + source.slice(end);
    if (next.length > MAX_COMMAND_SOURCE_LENGTH) { event.preventDefault(); change(next); }
  }
  function choose(option) { change(option.value, false); requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(option.value.length, option.value.length); }); }
  function update(recordId, values) { setHistory(current => current.map(record => record.id === recordId ? { ...record, ...values } : record)); }
  async function execute(event?: any, actor = 'user') {
    event?.preventDefault(); if (!canExecute || running.current) return;
    const request = { id: ++nextId.current, controller: new AbortController(), actor }; running.current = request;
    setBusy(true); setSuggesting(false); setCursor(-1); setIdentityNotice('');
    setHistory(current => [{ id: request.id, command: source.trim(), display: batchArgs ? `st-net ( … ) · ${batchArgs.items.length} fragmentos` : importArgs ? `con.dat { … } · ${importArgs.code.length} caracteres` : source.trim(), state: 'running', title: 'Ejecutando…', lines: [] }, ...current].slice(0, 20));
    try {
      const result = await executeHashcodCommand(parsed.ast, { signal: request.controller.signal, languages: importLanguages, ...(importLanguage ? { language: importLanguage } : {}) });
      if (!alive.current || running.current !== request || request.controller.signal.aborted) return;
      if (result.ownerId && owner.current !== undefined && result.ownerId !== owner.current) {
        discardIdentity('La sesión cambió. Vuelve a ejecutar la consulta.'); void verifyIdentity(); return;
      }
      if (result.ownerId) owner.current = result.ownerId;
      if (result.editorImport) {
        if (typeof onCodeImport !== 'function') throw new Error('No se pudo acceder al bloque de código. Vuelve a abrir Hashcod Command.');
        const applied = await onCodeImport(result.editorImport, { signal: request.controller.signal });
        if (!alive.current || running.current !== request || request.controller.signal.aborted) return;
        if (!applied) { update(request.id, { state: 'cancelled', title: 'Importación cancelada', lines: ['El código anterior se conservó.'] }); return; }
      }
      update(request.id, { state: result.cancelled ? 'cancelled' : 'done', title: text(result.title, 200), lines: Array.isArray(result.lines) ? result.lines.slice(0, 100).map(line => text(line)) : [], viewer: result.viewer || null, review: result.review || null });
      if (result.action) onNavigate?.(result.action);
    } catch (error) {
      if (alive.current && running.current === request) {
        if (['SESSION', 'ACCOUNT_CHANGED'].includes(error.code)) { discardIdentity('La sesión cambió. Vuelve a ejecutar la consulta.'); void verifyIdentity(); return; }
        update(request.id, { state: 'error', title: text(error.message || 'No se pudo ejecutar el comando.', 300), lines: [] });
      }
    } finally { if (alive.current && running.current === request) { running.current = null; setBusy(false); } }
  }
  function cancel(event) {
    event?.preventDefault();
    const request = running.current; if (!request) return;
    running.current = null; request.controller.abort(); setBusy(false);
    update(request.id, { state: 'cancelled', title: 'Consulta cancelada', lines: [] });
  }
  function keyboard(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && optionsOpen) { event.preventDefault(); event.stopPropagation(); setSuggesting(false); return; }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void execute(); return; }
    if (blockMode) return;
    if (optionsOpen && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setSelected(value => (value + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length); return; }
    if (optionsOpen && event.key === 'Enter' && canExecute) { event.preventDefault(); void execute(); return; }   // un comando válido se ejecuta; Tab completa
    if (optionsOpen && ['Tab', 'Enter'].includes(event.key)) { event.preventDefault(); choose(suggestions[active]); return; }
    if (!optionsOpen && event.key === 'ArrowUp' && history.length) { event.preventDefault(); const next = Math.min(history.length - 1, cursor + 1); setCursor(next); setSource(history[next].command); return; }
    if (!optionsOpen && event.key === 'ArrowDown' && cursor >= 0) { event.preventDefault(); const next = cursor - 1; setCursor(next); setSource(next < 0 ? '' : history[next].command); }
    if (!optionsOpen && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void execute(); }
  }
  return <section className="hcc-pane" data-code-pane="hashcod" aria-labelledby={`${id}-title`}>
    <header className="hcc-header"><div><Terminal size={16} aria-hidden="true" /><h2 id={`${id}-title`}>Hashcod Command</h2><span className="hcc-badge">Lenguaje propio</span></div><button type="button" className="hcc-clear" disabled={!history.length || busy} onClick={() => setHistory([])} aria-label="Limpiar historial de comandos"><Trash2 size={15} /></button></header>
    <div className="hcc-body">
      {draftNotice && <p className="hatch-modern-notice" role="status">{draftNotice}</p>}
      {identityNotice && <p className="hcc-identity" role="status">{identityNotice}</p>}
      <form className="hcc-form" onSubmit={execute}>
        <label htmlFor={`${id}-input`} className="hcc-input-label">Escribe un comando de Hashcod</label>
        <div className={`hcc-command-row${blockMode ? ' hcc-command-row--code' : ''}`}><div className="hcc-input-wrap"><ChevronRight size={17} aria-hidden="true" /><textarea ref={input} id={`${id}-input`} value={source} onChange={event => change(event.target.value)} onPaste={paste} onFocus={() => setSuggesting(true)} onBlur={() => setSuggesting(false)} onKeyDown={keyboard} maxLength={MAX_COMMAND_SOURCE_LENGTH} rows={blockMode ? 5 : 1} placeholder='hashcod ayuda, hashcod ver "archivo" o con.dat { código }' disabled={busy} autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} role="combobox" aria-autocomplete="list" aria-expanded={optionsOpen} aria-controls={optionsOpen ? `${id}-options` : undefined} aria-activedescendant={optionsOpen ? `${id}-option-${active}` : undefined} aria-describedby={`${id}-validation ${id}-keyboard`} aria-invalid={Boolean(inputError || source.trim() && parsed.error)} />
          {optionsOpen && <ul id={`${id}-options`} role="listbox" className="hcc-suggestions" aria-label="Comandos sugeridos">{suggestions.map((option, index) => <li key={option.value} role="presentation"><button type="button" role="option" id={`${id}-option-${index}`} aria-selected={index === active} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}><span>{option.label}</span><small>{option.description}</small></button></li>)}</ul>}
        </div>{busy ? <button type="button" className="hcc-run hcc-cancel" onClick={cancel}><Square size={13} />Cancelar</button> : <button type="submit" className="hcc-run" disabled={!canExecute}><Play size={13} />Ejecutar</button>}</div>
        <div id={`${id}-validation`} className={`hcc-validation${inputError ? ' is-error' : parsed.ast ? ' is-valid' : source.trim() ? ' is-error' : ''}`} role="status">{inputError ? <span>{inputError}</span> : parsed.ast ? <><Check size={12} /><span>{batchArgs?.reason || importArgs?.reason || definition?.description || 'Comando válido.'}</span></> : <span>{parsed.error || 'Abre herramientas o consulta datos con los permisos de tu sesión.'}</span>}</div>
        {importArgs && <div className="hcc-import-target">{requiresLanguage ? <><label htmlFor={`${id}-language`}>Elige el bloque de destino</label><select id={`${id}-language`} value={importLanguage} onChange={event => setImportLanguage(event.target.value)} disabled={busy}><option value="">Selecciona un lenguaje…</option>{importArgs.candidates.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></> : <span>Bloque de destino: <strong>{importArgs.candidates.find(item => item.id === importArgs.language)?.label || importArgs.language}</strong></span>}<small>{importArgs.code.length} caracteres · Se copia al editor; no se ejecuta.</small></div>}
        {batchArgs && <div className="hcc-stnet-targets" aria-label="Fragmentos de la minired">{batchArgs.items.map((item, index) => <div className="hcc-import-target" key={index}><strong>Fragmento {index + 1}</strong>{!item.language ? <><label htmlFor={`${id}-language-${index}`}>Lenguaje del fragmento {index + 1}</label><select id={`${id}-language-${index}`} value={importLanguages[index] || ''} onChange={event => setImportLanguages(current => ({ ...current, [index]: event.target.value }))} disabled={busy}><option value="">Selecciona un lenguaje…</option>{item.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}</select></> : <span>Bloque: {item.candidates.find(candidate => candidate.id === item.language)?.label}</span>}<small>{item.code.length} caracteres · No se ejecuta</small></div>)}{batchTargets.filter(Boolean).length !== new Set(batchTargets.filter(Boolean)).size && <p className="hcc-validation is-error">Usa un único fragmento por lenguaje.</p>}</div>}
        {parsed.ast && Object.keys(parsed.ast.args).length > 0 && <details className="hcc-plan"><summary>{importArgs || batchArgs ? 'Vista previa del código' : 'Ver parámetros validados'}</summary><pre>{batchArgs ? batchArgs.items.map((item, index) => `Fragmento ${index + 1}\n${item.code.slice(0, 700)}${item.code.length > 700 ? '\n… Vista parcial' : ''}`).join('\n\n') : importArgs ? importArgs.code.slice(0, 700) + (importArgs.code.length > 700 ? '\n… Vista previa limitada; se enviará el código completo.' : '') : JSON.stringify(parsed.ast.args, null, 2)}</pre></details>}
        <p id={`${id}-keyboard`} className="hcc-keyboard"><CornerDownLeft size={11} />{blockMode ? 'Enter añade una línea · Ctrl/⌘ + Enter prepara los bloques · st-net: separa con ; en una línea independiente' : 'Enter ejecuta un comando completo · Tab completa · ↑/↓ recupera historial'}</p>
      </form>
      <CommandWorkspacePanel codeAccess={codeAccess} onCodeAccess={setCodeAccess} onRestore={onWorkspaceRestore} commandBusy={busy} />
      <div className="hcc-examples" aria-label="Ejemplos de comandos">{COMMAND_EXAMPLES.map(example => <button type="button" key={example} disabled={busy} onClick={() => { change(example, false); input.current?.focus(); }}>{/^\s*con\.dat\b/i.test(example) ? 'con.dat { código }' : /^\s*st-net\b/i.test(example) ? 'st-net ( código ; código )' : example}</button>)}</div>
      <div className="hcc-results" role="log" aria-label="Resultados de comandos" aria-live="polite" aria-relevant="additions text">{!history.length && <p className="hcc-empty">El historial permanece solo en esta ventana. Los resultados aparecen al ejecutar un comando.</p>}{history.map(record => <article className={`hcc-record hcc-record--${record.state}`} key={record.id}><div className="hcc-record-command"><code>{record.display || record.command}</code>{record.state === 'running' ? <LoaderCircle className="hcc-spin" size={13} aria-label="En ejecución" /> : record.state === 'done' ? <Check size={13} aria-label="Completado" /> : null}</div><strong>{record.title}</strong>{record.lines.length > 0 && <pre>{record.lines.join('\n')}</pre>}{record.viewer && <FileTextViewer viewer={record.viewer} />}{!record.viewer && record.review && <div className="hcfv"><FileReview review={record.review} /></div>}</article>)}</div>
      <details className="hcc-reference"><summary>Comandos disponibles</summary><ul>{COMMANDS.map(command => <li key={command.id}><code>{command.syntax}</code><span>{command.description}</span></li>)}</ul></details>
    </div>
  </section>;
}



