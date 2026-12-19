import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './storage-quota.css';

// Cloud storage meter + the block shown when the quota is used up. The server (Supabase edge function) enforces the quota; this only tells
// the user, and lets them redeem the Biscuit token the administrator hands over after a payment. Nothing here can raise the quota by itself.
const ENDPOINT = '/api/hashcod-shared-storage';
const WHATSAPP = 'https://wa.me/18294721257?text=';
const mib = bytes => `${(Number(bytes || 0) / 1048576).toLocaleString('es', { maximumFractionDigits: 1 })} MiB`;

export default function StorageQuota({ active }) {
  const [status, setStatus] = useState(null), [dialog, setDialog] = useState(false), [reason, setReason] = useState('');
  const [token, setToken] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch(ENDPOINT, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (response.ok && data.ok) setStatus(data);
    } catch { /* the meter is informational: the server still enforces the quota */ }
  }, []);
  useEffect(() => { if (active) load(); }, [active, load]);
  useEffect(() => {
    const onLocked = event => {
      setReason(event.detail?.message || ''); setError(''); setDone(''); setDialog(true);
      if (event.detail?.storage) setStatus(current => ({ ...(current || {}), ...event.detail.storage, locked: true }));
      load();
    };
    const onTransfer = event => { if (!event.detail?.pending) load(); };
    window.addEventListener('hashcod:storage-locked', onLocked);
    window.addEventListener('hashcod:file-vault-transfer', onTransfer);
    return () => { window.removeEventListener('hashcod:storage-locked', onLocked); window.removeEventListener('hashcod:file-vault-transfer', onTransfer); };
  }, [load]);

  async function unlock(event) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action: 'unlock', biscuit: token.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo desbloquear.');
      setStatus(data); setToken(''); setDone(`Desbloqueado: +${mib(data.unlocked)}. Ya puedes subir archivos.`);
      window.dispatchEvent(new CustomEvent('hashcod:storage-unlocked'));
    } catch (failure) { setError(failure.message || 'No se pudo desbloquear.'); }
    finally { setBusy(false); }
  }

  // The listener lives as long as the Files component (uploads can also start from tools while the vault window is closed); the meter is drawn into the vault header when it is open.
  const [slot, setSlot] = useState(null);
  useEffect(() => { setSlot(active ? document.getElementById('d5FileVaultMeterSlot') : null); }, [active, status]);
  const ratio = status?.allowed ? Math.min(1, status.used / status.allowed) : 0;
  const message = `Hola, quiero ampliar mi almacenamiento en Hashcod. Mi referencia: ${status?.reference || ''}`;
  return <>
    {status && slot && createPortal(<div className="hsq-meter" data-locked={status.locked ? 'true' : undefined}>
      <div className="hsq-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)} aria-label="Almacenamiento en la nube usado"><span style={{ width: `${ratio * 100}%` }} /></div>
      <span className="hsq-text">{status.locked ? 'Almacenamiento agotado' : 'Almacenamiento'} · {mib(status.used)} de {mib(status.allowed)}</span>
      {status.locked && <button type="button" className="hsq-link" onClick={() => { setError(''); setDone(''); setDialog(true); }}>Pagar más y desbloquear</button>}
    </div>, slot)}
    {dialog && createPortal(<div className="hsq-backdrop" role="presentation">
      <section className="hsq-dialog" role="alertdialog" aria-modal="true" aria-labelledby="hsq-title">
        <h3 id="hsq-title">{done ? 'Almacenamiento ampliado' : 'Almacenamiento agotado'}</h3>
        {done ? <p role="status">{done}</p> : <>
          <p>{reason || 'Has usado todo tu almacenamiento en la nube.'}</p>
          {status && <p className="hsq-numbers">Usado {mib(status.used)} de {mib(status.allowed)}.</p>}
          <p>Para seguir subiendo archivos tienes que <strong>pagar más almacenamiento</strong>. Cuando el administrador confirme tu pago te entregará un <strong>token Biscuit</strong>: pégalo aquí para desbloquear. Cada token funciona una sola vez.</p>
          <a className="hsq-whatsapp" href={`${WHATSAPP}${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">Pedir ampliación por WhatsApp</a>
          <form onSubmit={unlock}>
            <label htmlFor="hsq-token">Token Biscuit</label>
            <textarea id="hsq-token" rows={4} maxLength={4096} spellCheck="false" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder="Pega aquí el token completo" required />
            {error && <p role="alert" className="hsq-error">{error}</p>}
            <button type="submit" disabled={busy || token.trim().length < 40}>{busy ? 'Verificando…' : 'Desbloquear'}</button>
          </form>
        </>}
        <button type="button" className="hsq-close" onClick={() => setDialog(false)}>{done ? 'Continuar' : 'Cerrar'}</button>
      </section>
    </div>, document.body)}
  </>;
}
