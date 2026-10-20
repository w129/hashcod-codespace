import { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { ExternalLink, LoaderCircle, Plug, RefreshCw, Sparkles, Unplug, UsersRound, X } from 'lucide-react';
import MagpieIcon from './MagpieIcon';
import { usePolicyAccepted } from './policy-consent';
import './magpie-tool.css';

const SESSION_INTERVAL = 5 * 60 * 1000;
const LIBRARY_TIMEOUT = 15000;
const FRAME_PREFIX = /^\/apps\/magpie\/[A-Za-z0-9_-]+\/$/;

export default function MagpieTool({ onClose }) {
  const id = useId();
  const accepted = usePolicyAccepted();
  const opener = useRef(document.activeElement);
  const frame = useRef(null);
  const alive = useRef(false);
  const requests = useRef(new Set());
  const sessionPending = useRef(false);
  const connectionVersion = useRef(0);
  const navigation = useRef(null);
  const navigationSequence = useRef(0);
  const close = useRef(onClose);
  close.current = onClose;
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [src, setSrc] = useState('');
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [error, setError] = useState('');
  const [activeSection, setActiveSection] = useState(null);
  const [pendingSection, setPendingSection] = useState(null);
  const [navigationError, setNavigationError] = useState(null);
  const [theme, setTheme] = useState('light');

  function cancelNavigation() {
    clearTimeout(navigation.current?.timer);
    navigation.current = null;
    setPendingSection(null);
  }

  function resetLibrary() {
    cancelNavigation();
    setActiveSection(null);
    setNavigationError(null);
    setTheme('light');
  }

  function armNavigationTimeout(pending) {
    pending.timer = setTimeout(() => {
      if (!alive.current || navigation.current !== pending || pending.phase !== 'loading') return;
      navigation.current = null;
      setPendingSection(null);
      setNavigationError({ section: pending.section, message: 'Magpie tardó demasiado en abrir la biblioteca. Inténtalo de nuevo.' });
    }, LIBRARY_TIMEOUT);
  }

  function openLibrary(section) {
    if (!frameLoaded || busy || navigation.current || !frame.current?.contentWindow) return;
    const requestId = `library-${Date.now().toString(36)}-${++navigationSequence.current}`;
    const pending = { section, requestId, phase: 'loading', timer: null };
    navigation.current = pending;
    armNavigationTimeout(pending);
    setNavigationError(null);
    setPendingSection(section);
    frame.current.contentWindow.postMessage({ type: 'hashcod-magpie-library-open', section, requestId }, '*');
  }

  async function api(body) {
    const controller = new AbortController();
    requests.current.add(controller);
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch('/api/magpie', {
        method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal,
      });
      let data;
      try { data = await response.json(); }
      catch { throw new Error('Magpie no respondió correctamente. Inténtalo de nuevo.'); }
      if (!response.ok || data?.ok !== true) throw new Error(data?.error || 'No se pudo conectar con Magpie. Inténtalo de nuevo.');
      return data;
    } catch (reason) {
      if (reason.name === 'AbortError') throw new Error('La conexión tardó demasiado. Comprueba tu instancia e inténtalo de nuevo.');
      if (reason instanceof TypeError) throw new Error('No se pudo conectar con Magpie. Comprueba tu conexión e inténtalo de nuevo.');
      throw new Error(reason.message || 'No se pudo conectar con Magpie.');
    } finally {
      clearTimeout(timeout);
      requests.current.delete(controller);
    }
  }

  function receiveSession(data, reload = false) {
    if (!FRAME_PREFIX.test(data.src || '')) throw new Error('No se pudo abrir una sesión segura de Magpie.');
    if (!alive.current) return;
    setConfigured(true);
    setUrl(data.url || '');
    if (reload) {
      resetLibrary();
      setFrameLoaded(false);
      if (frame.current) delete frame.current.dataset.loaded;
    }
    setSrc(current => reload ? data.src : current || data.src);
    // The opaque iframe has a unique origin. Only its own window receives this capability.
    frame.current?.contentWindow?.postMessage({ type: 'hashcod-magpie-session', prefix: data.src }, '*');
  }

  async function renewSession(reload = false) {
    if (sessionPending.current) return;
    sessionPending.current = true;
    const version = connectionVersion.current;
    try {
      const data = await api({ action: 'session' });
      if (version !== connectionVersion.current) return;
      receiveSession(data, reload);
      if (alive.current) setError('');
    } catch (reason) {
      if (alive.current && version === connectionVersion.current) setError(reason.message);
    } finally { sessionPending.current = false; }
  }

  async function load() {
    setLoading(true); setError('');
    try {
      const data = await api();
      if (!alive.current) return;
      setConfigured(data.configured === true);
      setUrl(data.url || '');
      if (data.configured) receiveSession(await api({ action: 'session' }));
    } catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setLoading(false); }
  }

  useEffect(() => {
    if (!accepted) { close.current(); return undefined; }
    alive.current = true;
    void load();
    function childMessage(event) {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data;
      if (data?.type === 'hashcod-magpie-library-pending') {
        const pending = navigation.current;
        if (!pending || data.requestId !== pending.requestId || data.section !== pending.section || !['confirmation', 'loading'].includes(data.phase) || pending.phase === data.phase) return;
        clearTimeout(pending.timer);
        pending.timer = null;
        pending.phase = data.phase;
        if (data.phase === 'loading') armNavigationTimeout(pending);
      }
      if (data?.type === 'hashcod-magpie-library-result') {
        const pending = navigation.current;
        if (!pending || data.requestId !== pending.requestId || data.section !== pending.section || typeof data.ok !== 'boolean') return;
        cancelNavigation();
        if (data.cancelled === true) return;
        if (data.ok) { setActiveSection(data.section); setNavigationError(null); }
        else setNavigationError({ section: data.section, message: typeof data.error === 'string' && data.error.length <= 240 ? data.error : 'No se pudo abrir la biblioteca de Magpie. Inténtalo de nuevo.' });
      }
      if (data?.type === 'hashcod-magpie-library-state' && (data.section === null || data.section === 'roles' || data.section === 'skills')) setActiveSection(data.section);
      if (data?.type === 'hashcod-magpie-theme' && (data.theme === 'light' || data.theme === 'dark')) setTheme(data.theme);
      if (data?.type === 'hashcod-magpie-close') close.current();
      if (event.data?.type === 'hashcod-magpie-ready') {
        cancelNavigation();
        setActiveSection(null);
        setNavigationError(null);
        frame.current.dataset.loaded = 'true';
        setFrameLoaded(true);
      }
    }
    window.addEventListener('message', childMessage);
    return () => {
      alive.current = false;
      clearTimeout(navigation.current?.timer);
      navigation.current = null;
      for (const controller of requests.current) controller.abort();
      window.removeEventListener('message', childMessage);
    };
  }, [accepted]);

  useEffect(() => {
    if (!src) return undefined;
    const interval = setInterval(() => void renewSession(), SESSION_INTERVAL);
    const timeout = setTimeout(() => {
      if (alive.current && frame.current?.dataset.loaded !== 'true') setError('Magpie no terminó de cargar. Comprueba que tu instancia esté disponible.');
    }, 30000);
    return () => { clearInterval(interval); clearTimeout(timeout); };
  }, [src]);

  async function connect(event) {
    event.preventDefault();
    if (busy) return;
    let origin;
    try {
      const address = new URL(url.trim());
      if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash || address.pathname !== '/') throw new Error();
      origin = address.origin;
    } catch {
      setError('Introduce la dirección HTTPS de tu instancia, sin rutas ni claves en la URL.'); return;
    }
    if (!/^[A-Za-z0-9._~-]{16,256}$/.test(key)) {
      setError('La clave web debe tener entre 16 y 256 caracteres: letras, números, punto, guion, guion bajo o ~.'); return;
    }
    const webKey = key;
    connectionVersion.current++;
    resetLibrary();
    setKey(''); setBusy(true); setError('');
    try { receiveSession(await api({ action: 'connect', url: origin, key: webKey })); }
    catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setBusy(false); }
  }

  async function disconnect() {
    if (busy) return;
    connectionVersion.current++;
    resetLibrary();
    setBusy(true); setError('');
    try {
      await api({ action: 'disconnect' });
      if (alive.current) { setSrc(''); setConfigured(false); setUrl(''); setFrameLoaded(false); }
    } catch (reason) { if (alive.current) setError(reason.message); }
    finally { if (alive.current) setBusy(false); }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="hmg-overlay" />
      <Dialog.Content data-magpie-theme={theme} className={`hmg-shell${src ? ' hmg-shell--connected' : ''}`}
        onPointerDownOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => { event.preventDefault(); requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : document.getElementById('d5MagpieTrigger'))?.focus()); }}>
        <header className="hmg-header">
          <div className="hmg-brand"><MagpieIcon width={26} height={26} /><div><Dialog.Title>Magpie</Dialog.Title><span>Interfaz original</span></div></div>
          <div className="hmg-header-actions">
            {src && <nav className="hmg-library-nav" aria-label="Biblioteca de Magpie" aria-busy={pendingSection !== null}>
              {[['roles', 'Roles', UsersRound], ['skills', 'Skills', Sparkles]].map(([section, label, Icon]) => <button key={section} type="button" className="hmg-library-button" aria-pressed={activeSection === section} disabled={!frameLoaded || busy || pendingSection !== null} onClick={() => openLibrary(section)} title={section === 'roles' ? 'Roles · Subagents de Magpie' : 'Skills de Magpie'}>
                {pendingSection === section ? <LoaderCircle className="hmg-spin" size={15} /> : <Icon size={15} />}<span>{label}</span>
              </button>)}
            </nav>}
            {src && <button type="button" className="hmg-icon-button" aria-label="Desconectar Magpie" title="Desconectar Magpie" disabled={busy} onClick={() => void disconnect()}><Unplug size={17} /></button>}
            <Dialog.Close className="hmg-icon-button" aria-label="Cerrar Magpie"><X size={19} /></Dialog.Close>
          </div>
        </header>
        <Dialog.Description className="hmg-sr-only">Magpie conecta los modelos y agentes de tu instancia personal. Los cambios se guardan en esa instancia.</Dialog.Description>
        {error && <div className="hmg-error" role="alert"><span>{error}</span><button type="button" disabled={busy || loading} onClick={() => void (src ? renewSession(!frameLoaded) : load())}><RefreshCw size={14} />Reintentar</button></div>}
        {navigationError && <div className="hmg-error" role="alert"><span>{navigationError.message}</span><button type="button" disabled={busy || !frameLoaded || pendingSection !== null} onClick={() => openLibrary(navigationError.section)}><RefreshCw size={14} />Reintentar</button></div>}
        {src ? <div className="hmg-frame-wrap">
          {!frameLoaded && <div className="hmg-loading" role="status"><LoaderCircle className="hmg-spin" size={22} />Abriendo Magpie…</div>}
          <iframe ref={frame} src={src} title="Magpie original" className="hmg-frame"
            sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer" />
        </div> : loading ? <div className="hmg-loading hmg-loading--setup" role="status"><LoaderCircle className="hmg-spin" size={22} />Comprobando conexión…</div> : <div className="hmg-setup">
          <div className="hmg-setup-mark"><MagpieIcon width={45} height={45} /></div>
          <h2>Conecta tu Magpie</h2>
          <p>La interfaz y funciones son las de Magpie. Los agentes y archivos corresponden al equipo donde ejecutes tu instancia.</p>
          <form onSubmit={connect} className="hmg-form">
            <label htmlFor={`${id}-url`}>Dirección de tu instancia</label>
            <input id={`${id}-url`} type="url" placeholder="https://magpie.tudominio.com" value={url} onChange={event => setUrl(event.target.value)} autoComplete="url" required maxLength={2048} disabled={busy} />
            <label htmlFor={`${id}-key`}>Clave web de Magpie</label>
            <input id={`${id}-key`} type="password" value={key} onChange={event => setKey(event.target.value)} autoComplete="off" spellCheck={false} minLength={16} maxLength={256} required disabled={busy} aria-describedby={`${id}-key-note`} />
            <small id={`${id}-key-note`}>Usa la clave web de tu instancia. La conexión se conserva cifrada para tu cuenta.</small>
            <button type="submit" className="hmg-connect" disabled={busy}>{busy ? <LoaderCircle className="hmg-spin" size={17} /> : <Plug size={17} />}{busy ? 'Conectando…' : 'Conectar Magpie'}</button>
          </form>
          {configured && <button type="button" className="hmg-text-button" disabled={busy} onClick={() => void disconnect()}>Eliminar conexión guardada</button>}
          <div className="hmg-help"><span>¿Aún no tienes una instancia?</span><a href="https://usemagpie.ai/docs" target="_blank" rel="noopener noreferrer">Instalar Magpie <ExternalLink size={13} /></a><a href="https://github.com/yetone/magpie" target="_blank" rel="noopener noreferrer">Código original <ExternalLink size={13} /></a></div>
        </div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
