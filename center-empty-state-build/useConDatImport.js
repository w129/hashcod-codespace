import { useEffect, useRef, useState } from 'react';
import { CONDAT_LANGUAGES, CONDAT_MAX_CODE_BYTES } from './condat-language.js';
import { getPane } from './hatch-pane-registry.js';
import { parseWorkspaceArchive } from './workspace-archive.js';

export default function useConDatImport({ open, editors, onApplied }) {
  const bindings = useRef(editors), applied = useRef(onApplied), pending = useRef(null);
  bindings.current = editors; applied.current = onApplied;
  const [confirmation, setConfirmation] = useState(null), [epochs, setEpochs] = useState({});
  const [activeLanguages, setActiveLanguages] = useState(null);
  function editorFor(language, workspace = false) {
    if (bindings.current[language]) return bindings.current[language];
    const pane = workspace && getPane(language);
    return pane && { value: pane.code, set: pane.setCode, original: pane.originalCode, ready: pane.ready, legacyHandle: pane.setCode };
  }

  function apply(task) {
    // React batches all setters: validate every destination before any write.
    for (const item of task.items) editorFor(item.language, task.workspace).set(item.code);
    setEpochs(current => {
      const next = { ...current }, changed = new Set(task.items.map(item => item.language));
      if (changed.has('css')) changed.add('html');
      for (const language of changed) next[language] = (current[language] || 0) + 1;
      return next;
    });
    setActiveLanguages([...new Set(task.items.map(item => item.language))]);   // solo se abren los bloques que recibieron código
    for (const item of task.items) applied.current?.(item.language, task);
    requestAnimationFrame(() => {
      const editor = editorFor(task.items[0].language, task.workspace), node = editor?.inputId ? document.getElementById(editor.inputId) : [...document.querySelectorAll('[data-code-pane]')].find(pane => pane.dataset.codePane === task.items[0].language)?.querySelector('textarea');
      node?.focus({ preventScroll: true }); node?.scrollIntoView({ block: 'nearest' });
    });
  }

  function settle(accept, notify = true) {
    const task = pending.current; if (!task) return;
    if (accept && task.verify) {
      if (task.verifying) return;
      task.verifying = true; setConfirmation(current => current && { ...current, verifying: true });
      Promise.resolve().then(() => task.verify()).then(() => {
        if (pending.current !== task || task.signal?.aborted) return;
        task.verify = null; settle(true);
      }).catch(error => {
        if (pending.current !== task) return;
        pending.current = null; task.signal?.removeEventListener('abort', task.onAbort);
        setConfirmation(null); task.reject(error);
      });
      return;
    }
    pending.current = null; task.signal?.removeEventListener('abort', task.onAbort);
    if (notify) setConfirmation(null);
    if (!accept || task.signal?.aborted) { task.resolve(false); return; }
    if (task.items.some(item => {
      const editor = editorFor(item.language, task.workspace);
      return !editor || editor.ready === false || typeof editor.set !== 'function' || editor.value !== item.previous || item.legacyHandle && item.legacyHandle !== editor.legacyHandle;
    })) {
      task.reject(new Error('Un bloque cambió mientras confirmabas. Vuelve a importar el código.')); return;
    }
    apply(task); task.resolve(true);
  }
  function restoreWorkspace(source, { signal, verify } = {}) {
    const archive = parseWorkspaceArchive(source);
    if (typeof verify !== 'function') throw new Error('No se pudo verificar la sesión de restauración.');
    const items = archive.blocks.map(block => {
      const editor = editorFor(block.id, true);
      if (!editor || typeof editor.set !== 'function' || editor.ready === false) throw new Error('Los bloques aún se están cargando. Espera un momento y vuelve a restaurar la copia.');
      return { language: block.id, label: block.filename, code: block.code, previous: editor.value, legacyHandle: editor.legacyHandle };
    });
    if (signal?.aborted || !open) return Promise.resolve(false);
    settle(false);
    return new Promise((resolve, reject) => {
      const task = { items, workspace: true, signal, verify, resolve, reject, onAbort: () => settle(false) };
      pending.current = task; signal?.addEventListener('abort', task.onAbort, { once: true });
      if (signal?.aborted) settle(false);
      else setConfirmation({ archive: true, label: 'la copia del espacio de trabajo', count: items.length, changed: items.filter(item => item.previous !== item.code).length,
        code: items.map(item => `--- ${item.label} ---\n${item.code}`).join('\n\n') });
    });
  }

  useEffect(() => { if (!open) { settle(false); setActiveLanguages(null); } }, [open]);
  useEffect(() => () => settle(false, false), []);

  function importCode(data, { signal } = {}) {
    const values = data?.batch === true ? data.items : [data];
    if (!Array.isArray(values) || !values.length || values.length > CONDAT_LANGUAGES.length) throw new Error('El lote de código no es válido.');
    let bytes = 0;
    const items = values.map(value => {
      const language = CONDAT_LANGUAGES.find(item => item.id === value?.language);
      if (!language || typeof value.code !== 'string' || !value.code.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value.code) || !bindings.current[language.id]) throw new Error('El código o el bloque de destino no son válidos.');
      if (bindings.current[language.id].ready === false) throw new Error('Espera a que se carguen los borradores de los nuevos lenguajes.');
      bytes += new TextEncoder().encode(value.code).length;
      return { language: language.id, label: language.label, code: value.code, previous: bindings.current[language.id].value };
    });
    if (bytes > CONDAT_MAX_CODE_BYTES || new Set(items.map(item => item.language)).size !== items.length) throw new Error('Usa hasta 64 KiB en total y un fragmento por lenguaje.');
    if (signal?.aborted || !open) return Promise.resolve(false);
    settle(false);
    const taskData = { items, batch: data?.batch === true };
    const drafts = items.filter(item => item.previous.trim() && item.previous !== bindings.current[item.language].original && item.previous !== item.code);
    if (!drafts.length) { apply(taskData); return Promise.resolve(true); }
    return new Promise((resolve, reject) => {
      const task = { ...taskData, signal, resolve, reject, onAbort: () => settle(false) };
      pending.current = task;
      signal?.addEventListener('abort', task.onAbort, { once: true });
      if (signal?.aborted) settle(false);
      else setConfirmation({ label: drafts.map(item => item.label).join(', '), batch: task.batch, count: drafts.length, code: items.map(item => task.batch ? `--- ${item.label} ---\n${item.code}` : item.code).join('\n\n') });
    });
  }
  return { importCode, restoreWorkspace, epochs, activeLanguages, closeBlocks: () => setActiveLanguages(null), showBlocks: ids => setActiveLanguages(current => [...new Set([...(current || []), ...ids])]), confirmation, confirm: () => settle(true), cancel: () => settle(false) };
}


