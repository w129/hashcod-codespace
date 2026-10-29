import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import AppInstallerIcon from './AppInstallerIcon';
import './tokenization.css';
import './app-installer-tool.css';

// Instalador APK: a static QR pointing at /instalador-apk (app-installer-page.php), the public page
// listing this platform's own Android apps (app-installer-lib.php) with real download links. No
// pairing/session involved — unlike TwinDesk's QR, this one never expires and is the same for
// everyone, so it's generated once per open rather than reissued from the server.
const PUBLIC_PATH = '/instalador-apk';

export default function AppInstallerTool({ onClose }) {
  const reduce = useReducedMotion();
  const [qrSrc, setQrSrc] = useState('');
  const [url, setUrl] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const fullUrl = window.location.origin + PUBLIC_PATH;
    setUrl(fullUrl);
    QRCode.toDataURL(fullUrl, { width: 220, margin: 1, color: { dark: '#141413', light: '#ffffff' } })
      .then(src => { if (alive.current) setQrSrc(src); }).catch(() => { if (alive.current) setQrSrc(''); });
    return () => {
      alive.current = false;
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="htk-shell htk-shell--wide hia" role="dialog" aria-modal="true" aria-labelledby="hia-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><AppInstallerIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Instalador APK</span><h2 id="hia-title">Instalar en tu teléfono</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="hia-stage">
        {qrSrc ? <img className="hia-qr" src={qrSrc} alt="Código QR a la lista de apps para Android" width="220" height="220" /> : <div className="hia-qr hia-qr--placeholder" aria-hidden="true" />}
        <p className="htk-muted">Escaneá este código con la cámara de tu teléfono, o abrí {url ? <a href={url} target="_blank" rel="noopener noreferrer">{url}</a> : 'el enlace'} directamente — ahí vas a ver las apps disponibles con su botón de descarga.</p>
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        Cada app que compilemos para Android se agrega a esta misma lista — no hace falta un QR nuevo por herramienta.
      </span></footer>
    </motion.section>
  </div>, document.body);
}
