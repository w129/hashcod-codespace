import { useEffect, useRef, useState } from 'react';
import { CONDAT_LANGUAGES, CONDAT_MAX_CODE_BYTES } from './condat-language.js';

export default function useConDatImport({ open, editors, onApplied }) {
  const bindings = useRef(editors), applied = useRef(onApplied), pending = useRef(null);
  bindings.current = editors; applied.current = onApplied;
  const [confirmation, setConfirmation] = useState(null), [epochs, setEpochs] = useState({});

  function apply(data) {
    const editor = bindings.current[data.language];
    editor.set(data.code);
    // Remount HTML in source mode before new HTML or linked CSS can reach a live preview.
    setEpochs(current => ({ ...current, [data.language]: (current[data.language] || 0) + 1, ...(data.language === 'css' ? { html: (current.html || 0) + 1 } : {}) }));
    applied.current?.(data.language);
    requestAnimationFrame(() => {
      const node = document.getElementById(editor.inputId);
      node?.focus({ preventScroll: true }); node?.scrollIntoView({ block: 'nearest' });
    });
  }

  function settle(accept, notify = true) {
    const task = pending.current; if (!task) return;
    pending.current = null; task.signal?.removeEventListener('abort', task.onAbort);
    if (notify) setConfirmation(null);
    if (!accept || task.signal?.aborted) { task.resolve(false); return; }
    if (bindings.current[task.language].value !== task.previous) { task.reject(new Error('El bloque cambió mientras confirmabas. Vuelve a importar el código.')); return; }
    apply(task); task.resolve(true);
  }

  useEffect(() => { if (!open) settle(false); }, [open]);
  useEffect(() => () => settle(false, false), []);

  function importCode(data, { signal } = {}) {
    const language = CONDAT_LANGUAGES.find(item => item.id === data?.language);
    if (!language || typeof data.code !== 'string' || !data.code.trim() || data.code.includes('\0') || new TextEncoder().encode(data.code).length > CONDAT_MAX_CODE_BYTES || !bindings.current[language.id]) throw new Error('El código o el bloque de destino no son válidos.');
    if (signal?.aborted || !open) return Promise.resolve(false);
    settle(false);
    const editor = bindings.current[language.id];
    if (!editor.value.trim() || editor.value === editor.original || editor.value === data.code) { apply(data); return Promise.resolve(true); }
    return new Promise((resolve, reject) => {
      const task = { language: language.id, label: language.label, code: data.code, previous: editor.value, signal, resolve, reject, onAbort: () => settle(false) };
      pending.current = task;
      signal?.addEventListener('abort', task.onAbort, { once: true });
      if (signal?.aborted) settle(false);
      else setConfirmation({ label: language.label, code: data.code });
    });
  }
  return { importCode, epochs, confirmation, confirm: () => settle(true), cancel: () => settle(false) };
}
