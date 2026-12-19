import { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { ExternalLink, LoaderCircle, Plug, RefreshCw, Unplug, X } from 'lucide-react';
import OpenDesignIcon from './OpenDesignIcon';
import { openDesignSession } from './open-design-session';
import './open-design-tool.css';

export default function OpenDesignTool({ onClose }) {
  const id = useId();
  const opener = useRef(document.activeElement as HTMLElement | null);
  const pending = useRef(new Set<AbortController>());
  const alive = useRef(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [url, setUrl] = useState('');
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');

  async function api(body?: any) {
    const controller = new AbortController();
    pending.current.add(controller);
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/api/open-design', {
        method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      let data;
      try { data = await response.json(); } catch { throw new Error('OpenDesign no respondió correctamente. Inténtalo de nuevo.'); }
      if (!response.ok || data?.ok !== true) throw new Error(typeof data?.error === 'string' && data.error.length <= 300 ? data.error : 'No se pudo abrir OpenDesign. Inténtalo de nuevo.');
      return data;
    } catch (reason) {
      if (reason.name === 'AbortError') throw new Error('La conexión tardó demasiado. Inténtalo de nuevo.');
      if (reason instanceof TypeError) throw new Error('Comprueba tu conexión e inténtalo de nuevo.');
      throw reason;
    } finally { clearTimeout(timeout); pending.current.delete(controller); }
  }

  function receive(data) {
    const next = openDesignSession(data, window.location.origin);
    if (!alive.current) return;
    setUrl(next.url); setSession(next); setConfigured(true);
  }

  async function load() {
    setLoading(true); setError('');
    try {
      const data = await api();
      if (!alive.current) return;
      setConfigured(data.configured === true);
      setUrl(typeof data.url === 'string' ? data.url : '');
      if (data.configured === true) receive(await api({ action: 'session' }));
    } catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setLoading(false); }
  }

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; for (const controller of pending.current) controller.abort(); };
  }, []);

  async function connect(event) {
    event.preventDefault();
    if (busy || loading) return;
    let instance;
    try {
      instance = new URL(url.trim());
      if (instance.protocol !== 'https:' || instance.username || instance.password || instance.pathname !== '/' || instance.search || instance.hash) throw new Error();
    } catch { setError('Introduce la dirección HTTPS de tu instancia, sin rutas, claves ni parámetros.'); return; }
    setBusy(true); setError('');
    try { receive(await api({ action: 'connect', url: instance.origin })); }
    catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setBusy(false); }
  }

  async function disconnect() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api({ action: 'disconnect' });
      if (alive.current) { setConfigured(false); setSession(null); setUrl(''); }
    } catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setBusy(false); }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="hod-overlay" />
      <Dialog.Content className={`hod-shell${session ? ' hod-shell--connected' : ''}`} onPointerDownOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => { event.preventDefault(); requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-slot="4-1"]'))?.focus()); }}>
        <header className="hod-header">
          <div className="hod-brand"><OpenDesignIcon width={28} height={28} /><div><Dialog.Title>OpenDesign</Dialog.Title><span>Aplicación original</span></div></div>
          <div className="hod-actions">
            {session && <><a className="hod-icon-button" href={session.url} target="_blank" rel="noopener noreferrer" aria-label="Abrir instancia de OpenDesign en otra pestaña" title="Abrir instancia"><ExternalLink size={17} /></a><button className="hod-icon-button" type="button" onClick={() => void disconnect()} disabled={busy} aria-label="Desconectar OpenDesign" title="Desconectar"><Unplug size={17} /></button></>}
            <Dialog.Close className="hod-icon-button" aria-label="Cerrar OpenDesign"><X size={20} /></Dialog.Close>
          </div>
        </header>
        <Dialog.Description className="hod-sr-only">OpenDesign original conectado a tu instancia personal. Los proyectos, agentes y archivos se gestionan en esa instancia.</Dialog.Description>
        {error && <div className="hod-error" role="alert"><span>{error}</span><button type="button" disabled={busy || loading} onClick={() => void load()}><RefreshCw size={14} />Reintentar</button></div>}
        {session ? <>
          <p className="hod-instance-note">Los proyectos se guardan en tu instancia. Si solicita acceso o no se muestra, <a href={session.url} target="_blank" rel="noopener noreferrer">abre la instancia e inicia sesión <ExternalLink size={12} /></a>.</p>
          <iframe key={session.src} title="OpenDesign original" className="hod-frame" src={session.src} referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-write; fullscreen" allowFullScreen />
        </> : loading ? <div className="hod-loading" role="status"><LoaderCircle className="hod-spin" size={23} /><span>Comprobando conexión…</span></div> : <div className="hod-setup">
          <OpenDesignIcon width={58} height={58} />
          <span className="hod-eyebrow">TU ESPACIO DE DISEÑO</span>
          <h2>Conecta tu OpenDesign</h2>
          <p>Usa su interfaz original para diseñar, trabajar con agentes y gestionar proyectos dentro del Toolbook.</p>
          <form className="hod-form" onSubmit={connect}>
            <label htmlFor={`${id}-url`}>Dirección de tu instancia</label>
            <input id={`${id}-url`} type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://design.tudominio.com" autoComplete="url" maxLength={2048} required disabled={busy} aria-describedby={`${id}-hint`} />
            <small id={`${id}-hint`}>Conecta una instancia personal de OpenDesign publicada con HTTPS. Inicia sesión y configura los modelos en la propia aplicación.</small>
            <button className="hod-connect" type="submit" disabled={busy}>{busy ? <LoaderCircle className="hod-spin" size={17} /> : <Plug size={17} />}{busy ? 'Conectando…' : 'Conectar OpenDesign'}</button>
          </form>
          {configured && <button className="hod-text-button" type="button" disabled={busy} onClick={() => void disconnect()}>Eliminar conexión guardada</button>}
          <div className="hod-help"><span>¿Aún no tienes una instancia?</span><a href="https://github.com/nexu-io/open-design/blob/main/QUICKSTART.md" target="_blank" rel="noopener noreferrer">Instalar OpenDesign <ExternalLink size={13} /></a></div>
        </div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
