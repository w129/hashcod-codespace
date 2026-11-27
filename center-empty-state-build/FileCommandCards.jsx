// Fichas de comando de Hashcod Command: cada archivo subido a Files tiene su ficha (CodeBlockCommand, pestaña «hashcod») con el
// comando `hashcod ver "archivo"`. «Ver en la consola» lo ejecuta en la consola de arriba; nada se descarga.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { FolderOpen, Terminal } from 'lucide-react';
import { CodeBlockCommand } from './CodeBlockCommand';
import { fileCommand, getFiles, subscribeFiles } from './file-command-store.js';
import { formatBytes, formatDate } from './FileTextViewer';
import './file-command.css';

const FIRST = 8;
const hashcodIcon = <span className="cbc-icon hfcmd-tab-icon" aria-hidden="true"><Terminal size={12} /></span>;

export function runInConsole(source) { window.dispatchEvent(new CustomEvent('hashcod:command-run', { detail: { source } })); }

export default function FileCommandCards() {
  const files = useSyncExternalStore(subscribeFiles, getFiles, getFiles);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => [...files].sort((a, b) => new Date(b.uploadedAt ?? 0).getTime() - new Date(a.uploadedAt ?? 0).getTime()), [files]);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return <section className="hfcmd" aria-labelledby="hfcmd-title">
    <header className="hfcmd-head">
      <span className="hfcmd-head-icon" aria-hidden="true"><FolderOpen size={15} /></span>
      <div><h3 id="hfcmd-title">Comandos de tus archivos</h3><p>Cada archivo que subes a Files crea aquí su comando. Ejecútalo para leerlo en la consola como texto, sin descargarlo.</p></div>
      <span className="hfcmd-count" aria-label={`${files.length} archivos`}>{files.length}</span>
    </header>
    {!sorted.length ? <div className="hfcmd-empty"><Terminal size={16} aria-hidden="true" /><span><strong>Todavía no hay archivos</strong>Sube un archivo a Files y su comando aparecerá aquí al instante.</span></div>
      : <ul className="hfcmd-grid">{shown.map(file => {
        const command = fileCommand(file.name);
        return <li className="hfcmd-card" key={file.id || file.name}>
          <CodeBlockCommand hashcod={command} show={['hashcod']} icons={{ hashcod: hashcodIcon }} className="hfcmd-command" />
          <div className="hfcmd-foot">
            <span className="hfcmd-file"><span className="hfcmd-name" title={file.name}>{file.name}</span><small>{formatBytes(file.size)} · {formatDate(file.uploadedAt)}</small></span>
            <button type="button" className="hfcmd-run" onClick={() => runInConsole(command)} aria-label={`Ver ${file.name} en la consola`}>Ver en la consola</button>
          </div>
        </li>;
      })}</ul>}
    {sorted.length > FIRST && <button type="button" className="hfcmd-more" onClick={() => setAll(value => !value)}>{all ? 'Mostrar menos' : `Mostrar ${sorted.length - FIRST} más`}</button>}
  </section>;
}
