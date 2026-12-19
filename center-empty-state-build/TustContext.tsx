import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { readHashcodCommandOwner } from './hashcod-command';

const TustContext = createContext(null);
const EMPTY = { ids: [], busy: false, ready: false, notice: '', toggle() {}, clear() {}, setBusy() {}, async ensureFreshOwner() { throw new Error('Reabre Hashcod Command para preparar Tust.'); } };

// Mounted only inside the open editor; closing it drops IDs and never persists source or selection.
export function TustProvider({ children }) {
  const [ids, setIds] = useState([]);
  const [busy, setBusyState] = useState(false);
  const [ready, setReady] = useState(false), [notice, setNotice] = useState('Verificando la cuenta de Tust…');
  const busyRef = useRef(false);
  const opening = useRef(null), lifetime = useRef(null), locked = useRef(false);
  const setBusy = useCallback(value => { busyRef.current = value; setBusyState(value); }, []);
  const ensureFreshOwner = useCallback(async ({ signal }: { signal?: AbortSignal } = {}) => {
    const initial = await opening.current;
    if (!initial || locked.current) throw new Error('No se pudo verificar la cuenta de apertura. Reabre Hashcod Command con tu sesión actual.');
    let current;
    try { current = await readHashcodCommandOwner({ signal }); }
    catch (failure) {
      if (failure.code === 'SESSION' || failure.code === 'ACCESS') {
        locked.current = true; setIds([]); setReady(false);
        setNotice('La sesión cambió. Se vació Tust; inicia sesión y reabre Hashcod Command.');
      }
      throw failure;
    }
    if (lifetime.current?.signal.aborted || signal?.aborted) throw new Error('La comprobación de la cuenta fue cancelada.');
    if (current !== initial || locked.current) {
      locked.current = true; setIds([]); setReady(false);
      const message = 'La cuenta cambió. Se vació Tust; reabre Hashcod Command antes de volver a seleccionar bloques.';
      setNotice(message); throw new Error(message);
    }
    return current;
  }, []);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; locked.current = false;
    opening.current = readHashcodCommandOwner({ signal: controller.signal }).then(owner => {
      if (!controller.signal.aborted) { setReady(true); setNotice(''); }
      return owner;
    }).catch(() => { if (!controller.signal.aborted) { setReady(false); setNotice('No se pudo verificar la cuenta. Reabre Hashcod Command con conexión para seleccionar Tust.'); } return null; });
    const verify = () => { if (!document.hidden && !busyRef.current && !locked.current) void ensureFreshOwner({ signal: controller.signal }).catch(() => {}); };
    window.addEventListener('focus', verify); document.addEventListener('visibilitychange', verify);
    return () => { controller.abort(); window.removeEventListener('focus', verify); document.removeEventListener('visibilitychange', verify); };
  }, [ensureFreshOwner]);
  const value = useMemo(() => ({
    ids, busy, ready, notice, setBusy, ensureFreshOwner,
    toggle(id) { if (!busyRef.current && ready && !locked.current) setIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]); },
    clear() { if (!busyRef.current) setIds([]); },
  }), [ids, busy, ready, notice, setBusy, ensureFreshOwner]);
  return <TustContext.Provider value={value}>{children}</TustContext.Provider>;
}

export function useTust() { return useContext(TustContext) || EMPTY; }
