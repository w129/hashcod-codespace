import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import DrawdbIcon from './DrawdbIcon';
import './drawdb-tool.css';

// drawDB (drawdb-io/drawdb, AGPL-3.0): the whole editor runs from the platform's own files at /apps/drawdb/ inside this frame.
// Diagrams are stored in the user's browser (IndexedDB); nothing is sent to a server. Source offer: /apps/drawdb/source.tar.gz.
const APP = '/apps/drawdb/editor';
const BACKUP = 'hashcod-drawdb-backup';

// The diagrams live in this browser's IndexedDB ("drawDB"). Because the frame shares the platform origin, the Toolbook can copy them to
// Files (which follow the account between the web and the desktop edition) and put them back: the way to move diagrams between editions.
const idb = (request: IDBRequest): Promise<any> => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function openDb(): Promise<IDBDatabase> { return idb(indexedDB.open('drawDB')); }
const allOf = (db: IDBDatabase, store: string): Promise<any[]> => idb(db.transaction(store, 'readonly').objectStore(store).getAll());

async function readBackup() {
  const db = await openDb();
  try {
    const diagrams = db.objectStoreNames.contains('diagrams') ? await allOf(db, 'diagrams') : [];
    const templates = db.objectStoreNames.contains('templates') ? (await allOf(db, 'templates')).filter(t => t.custom === 1 || t.custom === true) : [];
    return { format: BACKUP, version: 1, exportedAt: new Date().toISOString(), diagrams, templates };
  } finally { db.close(); }
}

async function writeBackup(data: any) {
  if (!data || data.format !== BACKUP || !Array.isArray(data.diagrams) || !Array.isArray(data.templates)) throw new Error('El archivo no es una copia de drawDB de Hashcod.');
  const db = await openDb();
  try {
    const put = async (store: string, rows: any[], key: string) => {
      const objectStore = () => db.transaction(store, 'readwrite').objectStore(store);
      let count = 0;
      for (const row of rows) {
        if (!row || typeof row !== 'object' || typeof row[key] !== 'string') continue;
        const existing = await idb(db.transaction(store, 'readonly').objectStore(store).index(key).getKey(row[key]));
        const { id, ...rest } = row;                              // the numeric id is local; the uuid (diagramId / templateId) is the identity
        await idb(objectStore().put(existing === undefined ? rest : { ...rest, id: existing }));
        count += 1;
      }
      return count;
    };
    return { diagrams: await put('diagrams', data.diagrams, 'diagramId'), templates: await put('templates', data.templates, 'templateId') };
  } finally { db.close(); }
}

export default function DrawdbTool({ onClose, onPublish }) {
  const [state, setState] = useState('loading');            // loading | ready | blocked
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const [frameKey, setFrameKey] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const reduce = useReducedMotion();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // Probe the entry document first so a missing platform period or a server without the build shows a clear message instead of a blank frame.
    fetch('/apps/drawdb/', { credentials: 'same-origin', method: 'HEAD' }).then(response => { if (alive.current) setState(response.ok ? 'ready' : response.status === 403 ? 'pro' : 'blocked'); }).catch(() => alive.current && setState('blocked'));
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive.current = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const saveBackup = useCallback(async () => {
    try {
      const data = await readBackup();
      if (!data.diagrams.length && !data.templates.length) { setNotice({ kind: 'error', text: 'Aún no hay diagramas que copiar.' }); return; }
      const file = new File([JSON.stringify(data)], `drawdb-copia-${data.exportedAt.slice(0, 10)}.json`, { type: 'application/json' });
      if (!onPublish) {                                              // no Files without Premium+: hand the backup over as a download
        const url = URL.createObjectURL(file), link = document.createElement('a');
        link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice({ kind: 'ok', text: `Copia descargada (${data.diagrams.length} diagrama(s)). Con «Restaurar copia» la vuelves a cargar.` });
        return;
      }
      const stored = await onPublish(file);
      setNotice(stored ? { kind: 'ok', text: `Copia guardada en Files (${data.diagrams.length} diagrama(s)).` } : { kind: 'error', text: 'No se guardó la copia. Revisa el aviso de Files.' });
    } catch (failure) { setNotice({ kind: 'error', text: failure.message || 'No se pudo crear la copia.' }); }
  }, [onPublish]);

  const restoreBackup = async file => {
    if (!file) return;
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error('El archivo es demasiado grande.');
      const result = await writeBackup(JSON.parse(await file.text()));
      setFrameKey(key => key + 1);                                  // reload the editor so it reads the restored diagrams
      setNotice({ kind: 'ok', text: `Restaurado: ${result.diagrams} diagrama(s) y ${result.templates} plantilla(s).` });
    } catch (failure) { setNotice({ kind: 'error', text: failure instanceof SyntaxError ? 'El archivo no es JSON válido.' : failure.message || 'No se pudo restaurar.' }); }
  };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5DrawdbTool" className="htk-shell htk-shell--wide hpx hdd" role="dialog" aria-modal="true" aria-labelledby="hdd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><DrawdbIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · drawDB</span><h2 id="hdd-title">Diagramas de base de datos</h2></div></div>
        <div className="hdd-actions">
          <button type="button" className="htk-button" disabled={state !== 'ready'} onClick={saveBackup}>{onPublish ? 'Copia en Files' : 'Descargar copia'}</button>
          <button type="button" className="htk-button" disabled={state !== 'ready'} onClick={() => picker.current?.click()}>Restaurar copia</button>
          <input ref={picker} type="file" accept="application/json,.json" hidden onChange={event => { restoreBackup(event.target.files?.[0]); event.target.value = ''; }} />
          <a className="htk-button" href={APP} target="_blank" rel="noopener noreferrer">Abrir en pestaña nueva</a>
          <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
      </header>
      {notice.text && <p className={notice.kind === 'ok' ? 'htk-notice' : 'htk-error'} role={notice.kind === 'ok' ? 'status' : 'alert'}>{notice.text}</p>}
      <div className="hdd-stage">
        {state === 'ready' && <iframe key={frameKey} className="hdd-frame" title="drawDB: editor de diagramas de base de datos" src={APP}
          sandbox="allow-scripts allow-same-origin allow-downloads allow-modals allow-popups allow-forms" allow="clipboard-read; clipboard-write" />}
        {state === 'loading' && <p className="htk-muted hdd-note" role="status">Cargando drawDB…</p>}
        {state === 'pro' && <p className="htk-error hdd-note" role="alert">Inicia la sesión en la plataforma (Entrar Gratis) para usar drawDB.</p>}
        {state === 'blocked' && <p className="htk-error hdd-note" role="alert">drawDB no está disponible en este servidor (falta compilarlo). Revisa el despliegue.</p>}
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        <a href="https://github.com/drawdb-io/drawdb" target="_blank" rel="noopener noreferrer">drawDB</a> (licencia <a href="/apps/drawdb/LICENSE" target="_blank" rel="noopener noreferrer">AGPL-3.0</a>) ·
        {' '}<a href="/apps/drawdb/source.tar.gz">Código fuente de esta versión</a> · Tus diagramas se guardan en este navegador; «Copia en Files» los lleva a tu cuenta (web y escritorio). Se ejecuta sin conexiones externas.</span></footer>
    </motion.section>
  </div>, document.body);
}
