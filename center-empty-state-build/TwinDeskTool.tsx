import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import TwinDeskIcon from './TwinDeskIcon';
import './tokenization.css';
import './twindesk-tool.css';

// TwinDesk: connect a phone to this account by scanning a QR code, then see and control its screen
// from here over WebRTC. The server (twindesk-api.php) only ever relays the one-time SDP/ICE
// handshake — once connected, video and input both travel peer-to-peer (or fail to, without a TURN
// relay, on a restrictive NAT: see twindesk-android/README.md). The Android app
// (twindesk-android/) that produces the video track and acts on input is still partly scaffolding;
// this panel is the real, working receiving end it connects to.
const POLL_MS = 3000;
const SIGNAL_POLL_MS = 1000;
const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
// Reopening the Toolbook panel used to call action=issue on every mount, silently handing out a
// brand-new code even while the one already on screen (and maybe mid-install on someone's phone)
// was still perfectly valid — the phone would then claim a code this tab had already abandoned.
// Cache the active code per-tab so reopening the panel resumes it instead of orphaning it.
const PAIR_CACHE_KEY = 'hashcod-twindesk-pair-v1';
function readCachedPair() {
  try {
    const data = JSON.parse(sessionStorage.getItem(PAIR_CACHE_KEY) || 'null');
    if (!data || typeof data.code !== 'string' || typeof data.expiresAt !== 'number' || data.expiresAt <= Date.now()) return null;
    return data;
  } catch { return null; }
}
function writeCachedPair(data) { try { sessionStorage.setItem(PAIR_CACHE_KEY, JSON.stringify(data)); } catch { /* storage unavailable */ } }

async function call(url: string, options?: RequestInit): Promise<any> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo conectar con la plataforma.');
  return data;
}
const postJson = (url, body) => call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function mmss(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function TwinDeskTool({ onClose }) {
  const reduce = useReducedMotion();
  const [pair, setPair] = useState({ status: 'loading', code: '', pairUrl: '', expiresAt: 0, error: '' });
  const [call_, setCall] = useState({ status: 'idle', error: '' }); // idle | negotiating | live | ended
  const [now, setNow] = useState(Date.now());
  const [qrSrc, setQrSrc] = useState('');
  const [debugStatus, setDebugStatus] = useState(''); // temporary: shows the raw status poll result
  const alive = useRef(true);
  const videoRef = useRef(null);
  const pcRef = useRef(null), dcRef = useRef(null);
  const sinceRef = useRef(0);
  const signalPollTimer = useRef(null);
  const statusPollTimer = useRef(null);

  const issue = useCallback(async () => {
    teardownCall();
    setCall({ status: 'idle', error: '' });
    setPair(s => ({ ...s, status: 'loading', error: '' }));
    try {
      const data = await call('/api/twindesk?action=issue');
      if (!alive.current) return;
      const next = { code: data.code, pairUrl: data.pairUrl, expiresAt: Date.now() + (data.expiresIn || 300) * 1000 };
      writeCachedPair(next);
      setPair({ status: 'ready', ...next, error: '' });
    } catch (e) { if (alive.current) setPair(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo generar el código.' })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function teardownCall() {
    clearInterval(signalPollTimer.current);
    try { dcRef.current?.close(); } catch { /* already closed */ }
    try { pcRef.current?.close(); } catch { /* already closed */ }
    dcRef.current = null; pcRef.current = null; sinceRef.current = 0;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  useEffect(() => {
    alive.current = true;
    const cached = readCachedPair();
    if (cached) setPair({ status: 'ready', ...cached, error: '' });
    else issue();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      alive.current = false;
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
      clearInterval(statusPollTimer.current);
      teardownCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issue, onClose]);

  // QR image (drawn client-side; the code never needs to round-trip through an image server).
  useEffect(() => {
    if (pair.status !== 'ready' || !pair.pairUrl) { setQrSrc(''); return; }
    let live = true;
    QRCode.toDataURL(pair.pairUrl, { width: 220, margin: 1, color: { dark: '#141413', light: '#ffffff' } })
      .then(url => { if (live) setQrSrc(url); }).catch(() => { if (live) setQrSrc(''); });
    return () => { live = false; };
  }, [pair.status, pair.pairUrl]);

  // Start the WebRTC handshake as soon as a phone claims the code.
  const startCall = useCallback(code => {
    setCall({ status: 'negotiating', error: '' });
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;
    pc.addTransceiver('video', { direction: 'recvonly' });
    const dc = pc.createDataChannel('twindesk-input');
    dcRef.current = dc;
    dc.onopen = () => { if (alive.current) setCall(s => ({ ...s, status: 'live' })); };
    dc.onclose = () => { if (alive.current) setCall(s => (s.status === 'ended' ? s : { ...s, status: 'negotiating' })); };
    pc.ontrack = event => { if (videoRef.current) videoRef.current.srcObject = event.streams[0]; };
    pc.onicecandidate = event => {
      if (event.candidate) postJson('/api/twindesk?action=signal', { action: 'signal', code, message: { type: 'ice', candidate: event.candidate.toJSON() } }).catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (!alive.current) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') setCall(s => ({ ...s, status: 'ended', error: s.error || 'Se perdió la conexión con el teléfono.' }));
    };

    (async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await postJson('/api/twindesk?action=signal', { action: 'signal', code, message: { type: 'offer', sdp: offer.sdp } });
      } catch (e) { if (alive.current) setCall({ status: 'ended', error: e?.message || 'No se pudo iniciar la conexión.' }); return; }

      sinceRef.current = 0;
      signalPollTimer.current = setInterval(async () => {
        try {
          const data = await call(`/api/twindesk?action=signal-poll&code=${encodeURIComponent(code)}&since=${sinceRef.current}`);
          for (const item of data.items || []) {
            sinceRef.current = Math.max(sinceRef.current, item.seq);
            const message = item.message || {};
            if (message.type === 'answer' && pc.signalingState !== 'stable') {
              await pc.setRemoteDescription({ type: 'answer', sdp: message.sdp });
            } else if (message.type === 'ice' && message.candidate) {
              try { await pc.addIceCandidate(message.candidate); } catch { /* a stray late candidate is harmless to drop */ }
            }
          }
        } catch { /* a missed poll just tries again next tick */ }
      }, SIGNAL_POLL_MS);
    })();
  }, []);

  // Poll pairing status while showing the QR; once a phone claims it, stop and start the WebRTC call.
  useEffect(() => {
    if (pair.status !== 'ready') return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    statusPollTimer.current = setInterval(async () => {
      if (Date.now() >= pair.expiresAt) { issue(); return; }
      try {
        const data = await call('/api/twindesk?action=status&code=' + encodeURIComponent(pair.code));
        if (!alive.current) return;
        setDebugStatus(`poll ${new Date().toLocaleTimeString()}: ${JSON.stringify(data)}`);
        if (data.status === 'connected') { clearInterval(statusPollTimer.current); setPair(s => ({ ...s, status: 'connected' })); startCall(pair.code); }
        else if (data.status === 'expired') issue();
      } catch (e) { if (alive.current) setDebugStatus(`poll ${new Date().toLocaleTimeString()}: ERROR ${e?.message || e}`); }
    }, POLL_MS);
    return () => { clearInterval(tick); clearInterval(statusPollTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair.status, pair.expiresAt, pair.code, issue, startCall]);

  // Forward a click/tap on the video as a normalized remote tap (0–1 of the phone's own screen size).
  function sendTap(event) {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open' || !videoRef.current) return;
    const rect = videoRef.current.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    dc.send(JSON.stringify({ type: 'tap', x, y }));
  }

  const remaining = pair.status === 'ready' ? (pair.expiresAt - now) / 1000 : 0;

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="htk-shell htk-shell--wide htd" role="dialog" aria-modal="true" aria-labelledby="htd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><TwinDeskIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · TwinDesk</span><h2 id="htd-title">
            {pair.status === 'connected' || call_.status !== 'idle' ? 'Tu teléfono' : 'Conectar tu teléfono'}
          </h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="htd-stage">
        {pair.status === 'loading' && <p className="htk-muted htd-note" role="status">Generando código…</p>}
        {pair.status === 'error' && <>
          <p className="htk-error htd-note" role="alert">{pair.error}</p>
          <button type="button" className="htk-button" onClick={issue}>Reintentar</button>
        </>}
        {pair.status === 'ready' && <div className="htd-pair">
          {qrSrc ? <img className="htd-qr" src={qrSrc} alt="Código QR para emparejar tu teléfono" width="220" height="220" /> : <div className="htd-qr htd-qr--placeholder" aria-hidden="true" />}
          <p className="htd-code">{pair.code}</p>
          <p className="htk-muted">Escaneá este código con la cámara de tu teléfono. Cambia en {mmss(remaining)} si no se usa.</p>
          <button type="button" className="htd-regen" onClick={issue} aria-label="Generar un código nuevo" title="Generar un código nuevo">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
              <path d="M16.941 7.059 19 5v4.8a1.2 1.2 0 0 1-1.2 1.2H13l1.823-1.823A4 4 0 0 0 12 8c-1.859 0-3.411 1.28-3.858 3H5.08C5.568 7.613 8.481 5 12 5c1.869 0 3.639.759 4.941 2.059M24 3.5V24H0V3.5C0 1.57 1.57 0 3.5 0h17C22.43 0 24 1.57 24 3.5m-3 0a.5.5 0 0 0-.5-.5h-17a.5.5 0 0 0-.5.5V21h18zM12 16a4 4 0 0 1-2.823-1.177L11 13H6.2A1.2 1.2 0 0 0 5 14.2V19l2.059-2.059A7 7 0 0 0 12 19c3.519 0 6.432-2.613 6.92-6h-3.062c-.447 1.72-1.999 3-3.858 3" />
            </svg>
          </button>
          {debugStatus && <p className="htk-muted" style={{ fontSize: 11, opacity: .6, marginTop: 10 }}>{debugStatus}</p>}
        </div>}
        {(pair.status === 'connected' || call_.status !== 'idle') && <div className="htd-call">
          <video ref={videoRef} className="htd-video" autoPlay playsInline onClick={sendTap} style={{ display: call_.status === 'live' ? 'block' : 'none' }} />
          {call_.status === 'negotiating' && <p className="htk-muted htd-note" role="status">Conectando con el teléfono…</p>}
          {call_.status === 'ended' && <>
            <p className="htk-error htd-note" role="alert">{call_.error || 'La conexión terminó.'}</p>
            <button type="button" className="htk-button" onClick={issue}>Generar un código nuevo</button>
          </>}
        </div>}
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        Basado en el proyecto <a href="https://github.com/InukaAsith/TwinDesk" target="_blank" rel="noopener noreferrer">TwinDesk</a> (GPL-3.0). Video e interacción viajan directo entre tu navegador y tu teléfono (WebRTC); la plataforma solo presenta la conexión inicial. Sin un servidor TURN, puede no conectar en redes muy restrictivas.
      </span></footer>
    </motion.section>
  </div>, document.body);
}
