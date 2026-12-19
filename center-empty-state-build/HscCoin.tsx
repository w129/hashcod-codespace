import React, { useState } from 'react';
import { signHscPayment } from './hsc-wallet.mjs';

const endpoint = '/api/constancia/hsc/coin';
const addressPattern = /^hsc1-[a-f0-9]{64}$/;
const amountPattern = /^\d{1,9}(?:[.,]\d{1,6})?$/;

function toUnits(amount) {
  if (!amountPattern.test(amount)) return '0';
  const [whole, fraction = ''] = amount.replace(',', '.').split('.');
  return (whole + fraction.padEnd(6, '0')).replace(/^0+(?=\d)/, '');
}

function hscAmount(units) {
  const padded = units.padStart(7, '0');
  const fraction = padded.slice(-6).replace(/0+$/, '');
  return padded.slice(0, -6) + (fraction ? '.' + fraction : '');
}

async function request(path: string, body?: Record<string, any>) {
  const response = await fetch(endpoint + path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body)
  } : { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || 'No se pudo completar la operación.');
  return result;
}

export default function HscCoin({ wallet }) {
  const [number, setNumber] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [file, setFile] = useState(null);
  const [phrase, setPhrase] = useState('');
  const [balance, setBalance] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [voteFiles, setVoteFiles] = useState([]);
  const units = toUnits(amount);

  async function publish(body: Record<string, any>, votes?: any) {
    const result = await request('', votes ? { ...body, votes } : body);
    if (result.proposal) {
      setPending({ body, proposal: result.proposal, threshold: result.threshold, set: result.set });
      setVoteFiles([]);
      setFeedback({ text: 'Propuesta preparada. Falta el quórum de validadores.' });
      return;
    }
    setPending(null);
    setVoteFiles([]);
    const { event, hash } = result;
    setFeedback({ text: body.action === 'mint' ? 'Se emitió 1 HSC a ' + event.to
      : 'Pago de ' + hscAmount(body.units) + ' HSC registrado.', hash });
    if (body.action === 'pay') {
      setBalance(null);
      setAmount('');
      setTo('');
    }
  }

  function downloadProposal() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(pending.proposal)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'hsc-proposal.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function finalize(event) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (voteFiles.length > 15 || voteFiles.some(file => file.size > 1024)) throw new Error('Archivos de voto inválidos.');
      const votes = await Promise.all(voteFiles.map(async file => JSON.parse(await file.text())));
      await publish(pending.body, votes);
    } catch (error) {
      setFeedback({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function run(action) {
    setBusy(true);
    setFeedback(null);
    setBalance(null);
    try {
      if (action === 'mint') {
        await publish({ action, number });
      } else {
        const { balance: account, network } = await request('/' + from);
        setBalance(account);
        if (action === 'pay') {
          if (file && file.size > 4096) throw new Error('El respaldo supera el tamaño permitido.');
          const backup = file ? JSON.parse(await file.text()) : wallet?.backup;
          const payment = { action, from, to, units, previous: account.previous };
          let proof;
          try { proof = await signHscPayment(backup, phrase, network, payment); }
          catch { throw new Error('Comprueba el respaldo y la frase de la billetera emisora.'); }
          await publish({ ...payment, ...proof });
        }
      }
    } catch (error) {
      setFeedback({ text: error.message, error: true });
    } finally {
      if (action === 'pay') setPhrase('');
      setBusy(false);
    }
  }

  return <section aria-label="Moneda HSC">
    <h3 className="hst-h">Moneda HSC</h3>
    <p className="htk-muted">Cada PSOT vigente puede emitir 1 HSC una vez a su billetera titular. Los pagos se registran en el libro de Hashcod.</p>
    <form className="hst-grid" onSubmit={event => { event.preventDefault(); run('mint'); }}>
      <label>PSOT para emitir HSC <input value={number} maxLength={14} placeholder="HC-2026-000005"
        disabled={busy} onChange={event => setNumber(event.target.value.trim().toUpperCase())} /></label>
      <button type="submit" className="htk-button" disabled={busy || Boolean(pending) || !/^HC-\d{4}-\d{6}$/.test(number)}>Emitir 1 HSC</button>
    </form>
    <form className="hst-grid" onSubmit={event => event.preventDefault()}>
      <label>Billetera emisora <input value={from} maxLength={69} spellCheck={false} disabled={busy}
        onChange={event => { setFrom(event.target.value.trim()); setBalance(null); }} /></label>
      {wallet && <button type="button" className="htk-button" disabled={busy}
        onClick={() => { setFrom(wallet.address); setBalance(null); }}>Usar billetera recién creada</button>}
      <button type="button" className="htk-button" disabled={busy || !addressPattern.test(from)} onClick={() => run('balance')}>Consultar saldo</button>
      {balance && <p role="status">Saldo: <strong>{hscAmount(balance.units)} HSC</strong></p>}
      <label>Dirección receptora <input value={to} maxLength={69} spellCheck={false} disabled={busy}
        onChange={event => setTo(event.target.value.trim())} /></label>
      <label>Importe HSC <input value={amount} maxLength={16} inputMode="decimal" placeholder="0.25" disabled={busy}
        onChange={event => setAmount(event.target.value)} /></label>
      <label>Respaldo de la billetera emisora <input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
      <label>Frase del respaldo <input type="password" autoComplete="new-password" maxLength={256} value={phrase} disabled={busy}
        onChange={event => setPhrase(event.target.value)} /></label>
      <button type="button" className="htk-button htk-button--primary" disabled={busy || Boolean(pending) || !addressPattern.test(from)
        || !addressPattern.test(to) || from === to || units === '0' || !phrase || !(file || wallet) || !globalThis.crypto?.subtle}
        onClick={() => run('pay')}>Firmar y enviar HSC</button>
    </form>
    {pending && <form className="hst-grid" onSubmit={finalize}>
      <p>Esta operación requiere al menos {pending.threshold} votos distintos.</p>
      <p style={{ overflowWrap: 'anywhere' }}>Identificador del conjunto de validadores: <code>{pending.set}</code></p>
      <button type="button" className="htk-button" disabled={busy} onClick={downloadProposal}>Descargar propuesta HSC</button>
      <label>Votos firmados <input type="file" multiple accept=".json,application/json" disabled={busy}
        onChange={event => setVoteFiles(Array.from(event.target.files ?? []))} /></label>
      <button type="submit" className="htk-button htk-button--primary" disabled={busy || voteFiles.length < pending.threshold}>Confirmar con quórum</button>
      <button type="button" className="htk-button" disabled={busy} onClick={() => { setPending(null); setVoteFiles([]); setFeedback(null); }}>Cerrar propuesta</button>
    </form>}
    {busy && <p role="status">Procesando…</p>}
    {feedback && <p className={feedback.error ? 'htk-error' : 'htk-notice'} role={feedback.error ? 'alert' : 'status'}
      style={{ overflowWrap: 'anywhere' }}>{feedback.text}{feedback.hash && <><br />Asiento: {feedback.hash}</>}</p>}
  </section>;
}
