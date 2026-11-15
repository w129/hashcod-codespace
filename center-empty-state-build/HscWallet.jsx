import React, { useState } from 'react';
import HscOwnership from './HscOwnership';
import HscCoin from './HscCoin';
import { createHscWallet, verifyHscWallet } from './hsc-wallet.mjs';

export default function HscWallet() {
  const [passphrase, setPassphrase] = useState('');
  const [wallet, setWallet] = useState(null);
  const [address, setAddress] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const supported = Boolean(globalThis.crypto?.subtle);

  async function run(restore) {
    setError('');
    setNotice('');
    setAddress('');
    setBusy(true);
    try {
      if (restore) {
        if (!file || file.size > 4096) throw new Error('Invalid backup size');
        setAddress(await verifyHscWallet(JSON.parse(await file.text()), passphrase));
        setNotice('Respaldo verificado con una firma Ed25519.');
      } else {
        const created = await createHscWallet(passphrase);
        setWallet(created);
        setAddress(created.address);
        setNotice('Billetera creada. Descarga el respaldo cifrado para conservarla.');
      }
    } catch (cause) {
      if (cause.name === 'NotSupportedError') {
        setError('Este navegador no admite Ed25519. Abre el panel en un navegador actualizado.');
      } else {
        setError(restore ? 'No se pudo abrir el respaldo. Comprueba el archivo y la frase.' : 'No se pudo crear la billetera.');
      }
    } finally {
      setPassphrase('');
      setBusy(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(wallet.backup, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = wallet.address + '.wallet.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="hst-body" aria-label="Red y billetera HSC">
    <h3 className="hst-h">Red y billetera HSC</h3>
    <p className="htk-muted">El libro de Hashcod registra las asignaciones y transferencias firmadas de HSC. El administrador publica las operaciones.</p>
    <p className="htk-muted">La billetera se crea en este navegador. Descarga el respaldo cifrado antes de cambiar de pestaña y conserva la frase para recuperarla.</p>
    {!supported && <p className="htk-error" role="alert">Se necesita HTTPS o un entorno local seguro para usar la billetera.</p>}
    <form className="hst-grid" onSubmit={event => event.preventDefault()}>
      <label>Frase del respaldo <input type="password" autoComplete="new-password" value={passphrase}
        minLength={12} maxLength={256} disabled={busy} onChange={event => setPassphrase(event.target.value)} /></label>
      <label>Respaldo cifrado <input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
      <div className="hst-actions">
        <button type="button" className="htk-button htk-button--primary" disabled={!supported || busy || passphrase.length < 12 || Boolean(wallet)}
          onClick={() => run(false)}>Crear billetera</button>
        <button type="button" className="htk-button" disabled={!supported || busy || !passphrase || !file}
          onClick={() => run(true)}>Verificar respaldo</button>
        {wallet && <button type="button" className="htk-button" onClick={download}>Descargar respaldo</button>}
      </div>
    </form>
    {busy && <p role="status">Procesando en el navegador…</p>}
    {error && <p className="htk-error" role="alert">{error}</p>}
    {notice && <p className="htk-notice" role="status">{notice}</p>}
    {address && <dl className="hst-result"><dt>Dirección pública de la billetera local</dt><dd className="hst-mono" style={{ overflowWrap: 'anywhere' }}>{address}</dd></dl>}
    <HscOwnership wallet={wallet} />
    <HscCoin wallet={wallet} />
    <section aria-label="Nodos de verificación HSC">
      <h3 className="hst-h">Nodos de verificación HSC</h3>
      <p className="htk-muted">Exporta el historial firmado de la moneda para verificarlo en un nodo independiente.</p>
      <a className="htk-button" href="/api/constancia/hsc/network/snapshot" download="hsc-snapshot.json">Descargar réplica firmada</a>
    </section>
  </section>;
}
