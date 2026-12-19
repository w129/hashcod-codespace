import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import './stirling-ring.css';
import PdfLaunchPanel from './PdfLaunchPanel';

declare module 'react' {
  interface IframeHTMLAttributes<T> { credentialless?: string }
}
const EDITOR_ORIGIN = 'https://apps.p.hashcodcodespace.dev';
const EDITOR_URL = EDITOR_ORIGIN + '/';
const ICON = '/assets/stirling-pdf/icon.png';
const MAX_BYTES = 25 * 1024 * 1024;

export default function StirlingRing({ children, onPublish }) {
  const privateSession = 'credentialless' in HTMLIFrameElement.prototype;
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [savedPdfs, setSavedPdfs] = useState([]);
  const [launchOpen, setLaunchOpen] = useState(false);
  const frame = useRef(null);
  const trigger = useRef(null);
  const launchTrigger = useRef(null);
  const inFlight = useRef(false);
  const publisher = useRef(onPublish);
  publisher.current = onPublish;

  useEffect(() => {
    if (!open || ready || !privateSession) return;
    const interval = setInterval(connect, 750);
    const timer = setTimeout(() => {
      clearInterval(interval);
      setStatus('No se pudo conectar con Stirling PDF.');
    }, 15000);
    return () => { clearTimeout(timer); clearInterval(interval); };
  }, [open, ready, attempt, privateSession]);

  useEffect(() => {
    if (!open) return;
    const receive = async event => {
      const editor = frame.current?.contentWindow;
      if (!editor || event.origin !== EDITOR_ORIGIN || event.source !== editor) return;
      const data = event.data;
      if (data?.type === 'hashcod:stirling-ready') {
        setReady(true);
        if (!inFlight.current) setStatus('');
        return;
      }
      if (!ready || data?.type !== 'hashcod:stirling-save' ||
          typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(data.id)) return;
      const reply = ok => editor.postMessage({ type: 'hashcod:stirling-saved', id: data.id, ok }, EDITOR_ORIGIN);
      if (inFlight.current) {
        reply(false);
        return;
      }
      const { name, bytes } = data;
      if (typeof name !== 'string' || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name) ||
          !/\.pdf$/i.test(name) || !(bytes instanceof ArrayBuffer) || bytes.byteLength < 5 ||
          bytes.byteLength > MAX_BYTES || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
        setStatus('Files admite PDF válidos de hasta 25 MB desde esta herramienta.');
        reply(false);
        return;
      }

      inFlight.current = true;
      setStatus('Esperando la confirmación de Files…');
      let stored = false;
      try {
        const pdf = new File([bytes], name, { type: 'application/pdf' });
        stored = await publisher.current(pdf);
        if (stored) setSavedPdfs(current => [pdf, ...current.filter(item => item.name !== pdf.name)].slice(0, 5));
      } catch {
        // The existing Files workflow surfaces its own upload errors.
      } finally {
        inFlight.current = false;
        setStatus(stored ? 'Guardado en Files.' : 'No se guardó en Files. Puedes reintentar desde el editor.');
        reply(Boolean(stored));
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [open, ready]);

  function changeOpen(next) {
    if (inFlight.current) return;
    setReady(false);
    setStatus('');
    setSavedPdfs([]);
    setLaunchOpen(false);
    setOpen(next);
  }

  function connect() {
    frame.current?.contentWindow?.postMessage({ type: 'hashcod:stirling-host' }, EDITOR_ORIGIN);
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen} modal={false}>
      <div className="hsr-files">
        <div className="hsr-washer">
          <Dialog.Trigger ref={trigger} className="hsr-trigger" aria-label="Abrir Stirling PDF" title="Stirling PDF">
            <img src={ICON} width="27" height="27" alt="" />
          </Dialog.Trigger>
        </div>
        <div className="hsr-explorer">{children}</div>
      </div>
      <Dialog.Portal>
        <div className="hsr-backdrop" />
        <Dialog.Content className="hsr-editor"
          onInteractOutside={event => event.preventDefault()}
          onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
          <header>
            <Dialog.Title>Stirling PDF</Dialog.Title>
            <div className="hsr-editor-actions">
              <button type="button" ref={launchTrigger} className="hsr-launch-trigger" aria-expanded={launchOpen} onClick={() => setLaunchOpen(value => !value)}>{launchOpen ? 'Volver al editor' : 'Launch PDF'}</button>
              <Dialog.Close className="hsr-close" aria-label="Cerrar Stirling PDF">×</Dialog.Close>
            </div>
          </header>
          <Dialog.Description className="hsr-description">Guarda los PDF editados en Files.</Dialog.Description>
          <div className="hsr-status" role="status">
            {!privateSession ? 'Abre la herramienta en Chrome o Edge para mantener una sesión de documentos aislada.' : status || (!ready && 'Abriendo Stirling PDF…')}
            {!ready && status && <button type="button" onClick={() => { setStatus(''); setAttempt(value => value + 1); }}>Reintentar</button>}
          </div>
          {privateSession && <iframe hidden={launchOpen} credentialless="" key={attempt} ref={frame} title="Editor Stirling PDF" src={EDITOR_URL} onLoad={connect}
            sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"
            referrerPolicy="no-referrer" /> }
          {launchOpen && <PdfLaunchPanel files={savedPdfs} onClose={() => { setLaunchOpen(false); launchTrigger.current?.focus(); }} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
