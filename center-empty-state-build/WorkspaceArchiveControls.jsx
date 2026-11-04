import { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { getPanes } from './hatch-pane-registry.js';
import { readHashcodCommandOwner } from './hashcod-command.js';
import { encodeWorkspaceArchive, MAX_ARCHIVE_BYTES, parseWorkspaceArchive } from './workspace-archive.js';

export default function WorkspaceArchiveControls({ onRestore, commandBusy }) {
  const fileInput = useRef(null), work = useRef(null), lifetime = useRef(null), opening = useRef(null), latest = useRef(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  latest.current = { onRestore, commandBusy };
  useEffect(() => {
    const controller = lifetime.current = new AbortController();
    // Bind restore ownership at opening; a later account cannot adopt a mounted workspace.
    opening.current = readHashcodCommandOwner({ signal: controller.signal }).catch(() => null);
    return () => { controller.abort(); work.current?.abort(); work.current = null; };
  }, []);

  function download() {
    try {
      const panes = getPanes(), source = encodeWorkspaceArchive(panes);
      const url = URL.createObjectURL(new Blob([source], { type: 'application/json;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `hashcod-workspace-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`Copia descargada con ${panes.length} bloques. Consérvala en un lugar seguro: contiene tu código.`);
    } catch (error) { setMessage(error.message); }
  }

  async function restore(event) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || work.current || latest.current.commandBusy) return;
    if (file.size > MAX_ARCHIVE_BYTES) { setMessage('El archivo de copia admite hasta 8 MiB.'); return; }
    const controller = new AbortController(); work.current = controller; setBusy(true); setMessage('Comprobando la copia…');
    const live = () => !lifetime.current.signal.aborted && !controller.signal.aborted && work.current === controller;
    async function verify() {
      const original = await opening.current;
      if (!original) throw new Error('No se pudo verificar la sesión de apertura. Reabre Hashcod Command con conexión.');
      const owner = await readHashcodCommandOwner({ signal: controller.signal });
      if (!live() || owner !== original) throw new Error('La sesión cambió. Se conservó el código anterior; reabre Hashcod Command.');
      if (latest.current.commandBusy) throw new Error('Cancela el comando activo antes de restaurar la copia.');
    }
    try {
      await verify();
      let source; try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error('La copia debe ser un archivo JSON con texto UTF-8 válido.'); }
      const archive = parseWorkspaceArchive(source); await verify();
      const applied = await latest.current.onRestore(source, { signal: controller.signal, verify });
      if (live()) setMessage(applied ? `${archive.blocks.length} bloques restaurados. No se ejecutó código.` : 'Restauración cancelada. Se conservó el código anterior.');
    } catch (error) { if (live()) setMessage(error.message || 'No se pudo restaurar la copia.'); }
    finally { if (work.current === controller) { work.current = null; setBusy(false); } }
  }

  return <div className="hcc-archive" data-webmcp-control>
    <div><button type="button" onClick={download} disabled={busy || commandBusy}><Download size={13} aria-hidden="true" />Descargar copia</button><button type="button" onClick={() => fileInput.current?.click()} disabled={busy || commandBusy || typeof onRestore !== 'function'}><Upload size={13} aria-hidden="true" />Restaurar copia</button></div>
    <input ref={fileInput} type="file" accept=".json,application/json" aria-label="Archivo de copia del espacio de trabajo" hidden onChange={restore} />
    <p>Se incluyen los bloques abiertos. Si activaste una minired, usa «Mostrar todos los bloques» para una copia completa. La descarga funciona sin conexión.</p>
    {message && <p role="status">{message}</p>}
  </div>;
}
