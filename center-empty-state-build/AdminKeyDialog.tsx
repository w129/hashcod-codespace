import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import DecryptedText from './react-bits/DecryptedText';
import ShinyText from './react-bits/ShinyText';
import { Progress, ProgressIndicator } from './animate-ui/progress';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import './admin-key-dialog.css';

// Administrator entry window: ML-DSA-87 challenge-response. Built from React Bits (DecryptedText, ShinyText), Animate UI (Progress, Accordion)
// and the Beautiful UI atoms used by RecommendationCard (chip, pill, buttons, card tokens). The network side lives in components/admin-device.js,
// which hands this window `api.challenge()` and `api.submit(token, signature)`; without this bundle admin-device.js shows its own plain window.

function Chip({ children }) { return <span className="hak-chip">{children}</span>; }
function Pill({ tone, children }: { tone?: string; children?: React.ReactNode }) { return <span className={`hak-pill${tone ? ` hak-pill--${tone}` : ''}`}>{children}</span>; }
function Button({ variant = 'secondary', ...props }) { return <button type="button" className={`hak-button hak-button--${variant}`} {...props} />; }

function KeyGlyph() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2" /></svg>;
}

const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const ipOf = message => (String(message).split('|')[1] || '');

export function AdminKeyDialog({ api, onDone, onCancel }) {
  const id = useId();
  const reduce = useReducedMotion();
  const [challenge, setChallenge] = useState({ message: '', token: '', total: 120, at: 0, n: 0 });
  const [left, setLeft] = useState(120);
  const [signature, setSignature] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true), sigRef = useRef(null), cardRef = useRef(null);

  const fresh = useCallback(async () => {
    setBusy(true);
    try {
      const data = await api.challenge();
      if (!alive.current) return;
      setChallenge(c => ({ message: data.message, token: data.token, total: data.expiresIn || 120, at: Date.now(), n: c.n + 1 }));
      setSignature(''); setCopied(false); setLeft(data.expiresIn || 120);
      setTimeout(() => sigRef.current?.focus(), 50);
    } catch (e) { if (alive.current) { setError(e?.message || 'No se pudo pedir el reto.'); } }
    finally { if (alive.current) setBusy(false); }
  }, [api]);

  useEffect(() => { alive.current = true; fresh(); return () => { alive.current = false; }; }, [fresh]);

  // countdown: when the challenge expires a new one is requested by itself
  useEffect(() => {
    if (!challenge.at) return undefined;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil(challenge.total - (Date.now() - challenge.at) / 1000));
      setLeft(remaining);
      if (remaining === 0) { clearInterval(timer); fresh(); }
    }, 500);
    return () => clearInterval(timer);
  }, [challenge.at, challenge.total, fresh]);

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape' && !busy) onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  async function copy() {
    try { await navigator.clipboard.writeText(challenge.message); setCopied(true); setError(''); }
    catch { (document.getElementById('hashcodAdminChallenge') as HTMLTextAreaElement | null)?.select(); }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (signature.replace(/\s+/g, '').length < 100) { setError('Pega la firma completa.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api.submit(challenge.token, signature);
      onDone(result);
    } catch (e) {
      if (!alive.current) return;
      setError(e?.message || 'Firma no válida.');
      setBusy(false);
      fresh();                     // a used challenge is burned: always hand out a new one
    }
  }

  const percent = Math.max(0, Math.min(100, (left / (challenge.total || 120)) * 100));
  const low = left <= 20;
  const ip = ipOf(challenge.message);

  return <motion.div id="hashcodAdminKey" className="hak-backdrop" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
    initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
    <motion.form ref={cardRef} className="hak-card" onSubmit={submit} noValidate
      initial={reduce ? false : { opacity: 0, y: 14, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}>
      <header className="hak-head">
        <span className="hak-icon"><KeyGlyph /></span>
        <div className="hak-head-text">
          <h2 id={`${id}-title`} className="hak-title">Entrar como administrador</h2>
          <p className="hak-sub"><ShinyText text="Firma post-cuántica ML-DSA-87" color="#8a8a8a" shineColor="#202020" speed={2.6} /></p>
        </div>
      </header>
      <div className="hak-meta">
        {ip && <Chip>{ip}</Chip>}
        <Pill tone="green">un solo uso</Pill>
        <Pill>{`caduca en ${clock(left)}`}</Pill>
      </div>
      <Progress value={percent} className="hak-progress" data-low={low} aria-label="Tiempo restante del reto">
        <ProgressIndicator className="hak-progress-bar" />
      </Progress>

      <div className="hak-step">
        <label htmlFor="hashcodAdminChallenge" className="hak-label">
          <span className="hak-num">1</span>
          <span>
            {challenge.message
              ? <DecryptedText key={challenge.n} text="Firma este texto con tu clave" animateOn="view" speed={28} maxIterations={7} sequential revealDirection="start" characters="ABCDEFGHJKLMNPQRSTUVWXYZ0123456789" />
              : 'Pidiendo el reto…'}
          </span>
        </label>
        <textarea id="hashcodAdminChallenge" className="hak-mono hak-challenge" readOnly rows={3} value={challenge.message || '…'} />
        <Button onClick={copy} disabled={!challenge.message}>{copied ? 'Copiado ✓' : 'Copiar texto'}</Button>
      </div>

      <div className="hak-step">
        <label htmlFor="hashcodAdminSignature" className="hak-label"><span className="hak-num">2</span><span>Pega aquí la firma (base64)</span></label>
        <textarea id="hashcodAdminSignature" ref={sigRef} className="hak-mono" rows={4} spellCheck={false} autoComplete="off" value={signature}
          onChange={event => setSignature(event.target.value)} disabled={busy && !error} />
      </div>

      <Accordion type="single" collapsible className="hak-help">
        <AccordionItem value="how">
          <AccordionTrigger>¿Cómo firmo el texto?</AccordionTrigger>
          <AccordionContent>
            <ol className="hak-steps">
              <li>Pulsa <strong>Copiar texto</strong>.</li>
              <li>En tu equipo, abre la carpeta del firmador y haz doble clic en <code>3-firmar.bat</code>.</li>
              <li>Cuando diga «Firma copiada», vuelve aquí, pégala en el cuadro 2 y pulsa <strong>Entrar</strong>.</li>
            </ol>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      <p className="hak-error" role="alert" aria-live="assertive">{error}</p>
      <div className="hak-actions">
        <Button type="submit" variant="primary" disabled={busy || !challenge.token}>
          {busy && !error ? <ShinyText text="Verificando…" color="#c9c9c9" shineColor="#ffffff" speed={1.4} /> : 'Entrar'}
        </Button>
        <Button onClick={onCancel} disabled={busy && !error}>Cancelar</Button>
      </div>
    </motion.form>
  </motion.div>;
}

// admin-device.js calls this with { challenge(), submit(token, signature) }; it resolves with the server reply or rejects when cancelled.
export function openAdminKeyDialog(api) {
  return new Promise((resolve, reject) => {
    const host = document.createElement('div');
    host.className = 'hak-host';
    document.body.appendChild(host);
    const root = createRoot(host);
    const close = () => { root.unmount(); host.remove(); };
    const view = open => root.render(<AnimatePresence>{open && <AdminKeyDialog api={api}
      onDone={result => { view(false); setTimeout(close, 220); resolve(result); }}
      onCancel={() => { view(false); setTimeout(close, 220); reject(new Error('Entrada de administrador cancelada.')); }} />}</AnimatePresence>);
    view(true);
  });
}
