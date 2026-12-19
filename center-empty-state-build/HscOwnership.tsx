import React, { useState } from 'react';
import { signHscTransfer } from './hsc-wallet.mjs';

const validNumber = /^HC-\d{4}-\d{6}$/;
const validAddress = /^hsc1-[a-f0-9]{64}$/;

async function ownershipRequest(number: string, body?: Record<string, any>) {
  const options: RequestInit = body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body)
  } : { cache: 'no-store' };
  const response = await fetch('/api/constancia/hsc/ownership/' + number, options);
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || 'No se pudo consultar el registro HSC.');
  return result;
}

export default function HscOwnership({ wallet }) {
  const [number, setNumber] = useState('');
  const [record, setRecord] = useState<any>(null);
  const [recipient, setRecipient] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function lookup(event) {
    event.preventDefault();
    setBusy(true);
    setRecord(null);
    setError('');
    setNotice('');
    try {
      setRecord(await ownershipRequest(number));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const transfer = Boolean(record.ownership);
    try {
      const body: Record<string, any> = { action: transfer ? 'transfer' : 'assign', to: recipient };
      if (transfer) {
        if (file && file.size > 4096) throw new Error('El archivo de respaldo supera el tamaño permitido.');
        const backup = file ? JSON.parse(await file.text()) : wallet?.backup;
        try {
          Object.assign(body, await signHscTransfer(backup, phrase, record, recipient));
        } catch {
          throw new Error('Verifica el respaldo y la frase de la billetera titular.');
        }
        body.previousOwnership = record.ownership.hash;
      }
      const result = await ownershipRequest(record.number, body);
      setRecord({ ...record, ownership: result.ownership });
      setRecipient('');
      setNotice(transfer ? 'Transferencia registrada.' : 'Billetera asignada.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setPhrase('');
      setBusy(false);
    }
  }

  const owner = record?.ownership;
  return <section aria-label="Titularidad HSC">
    <h3 className="hst-h">Titularidad HSC</h3>
    <form className="hst-grid" onSubmit={lookup}>
      <label>Número de constancia <input value={number} maxLength={14} placeholder="HC-2026-000005"
        disabled={busy} onChange={event => { setNumber(event.target.value.toUpperCase().trim()); setRecord(null); setError(''); setNotice(''); }} /></label>
      <button className="htk-button" disabled={busy || !validNumber.test(number)}>Consultar HSC</button>
    </form>
    {record && <>
      <dl className="hst-result">
        <dt>Estado</dt><dd>{record.status}</dd>
        <dt>Billetera titular</dt><dd className="hst-mono" style={{ overflowWrap: 'anywhere' }}>{owner?.address ?? 'Sin asignar'}</dd>
        {owner && <><dt>Asiento de titularidad #{owner.sequence}</dt><dd className="hst-mono" style={{ overflowWrap: 'anywhere' }}>{owner.hash}</dd></>}
      </dl>
      {record.status === 'vigente' && <form className="hst-grid" onSubmit={submit}>
        <label>Dirección de destino <input value={recipient} maxLength={69} spellCheck={false}
          disabled={busy} onChange={event => setRecipient(event.target.value.trim())} /></label>
        {!owner && wallet && <button type="button" className="htk-button" disabled={busy} onClick={() => setRecipient(wallet.address)}>Usar billetera recién creada</button>}
        {owner && <>
          <label>Respaldo de la billetera titular <input type="file" accept=".json,application/json" disabled={busy}
            onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
          <label>Frase del respaldo <input type="password" autoComplete="new-password" maxLength={256} value={phrase}
            disabled={busy} onChange={event => setPhrase(event.target.value)} /></label>
        </>}
        <p className="htk-muted">{record.visibility === 'public' ? 'La billetera titular se mostrará en el JSON público del HSC. ' : ''}Comprueba la dirección de destino antes de registrar la operación.</p>
        <button className="htk-button htk-button--primary" disabled={busy || !validAddress.test(recipient)
          || (owner && (recipient === owner.address || !phrase || !(file || wallet) || !globalThis.crypto?.subtle))}>
          {owner ? 'Firmar y transferir' : 'Asignar titular inicial'}
        </button>
      </form>}
    </>}
    {busy && <p role="status">Procesando…</p>}
    {notice && <p className="htk-notice" role="status">{notice}</p>}
    {error && <p className="htk-error" role="alert">{error}</p>}
  </section>;
}
