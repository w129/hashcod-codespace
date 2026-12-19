import React, { useCallback, useEffect, useState } from 'react';
import { adminDeviceCall, registerPasskey, actionProof, passkeysSupported } from './adminPasskey';

// Seguridad › Entradas de administrador: the second proof of the administrator's entry and its tamper-evident log.
//  - Llaves de hardware (WebAuthn passkeys, ECDSA P-256): once one is enrolled, entering needs the ML-DSA-87 signature AND the passkey,
//    and deleting an account, granting/revoking Pro or removing a passkey needs a fresh passkey proof of that exact action.
//  - Registro encadenado: every admin event is a link  h_i = SHA-256(h_{i-1} ‖ i ‖ t ‖ event ‖ data); the server re-walks the chain here.
// Data: POST /api/admin-device/passkeys | passkey-register(-options) | passkey-remove | audit (admin-passkey-lib.php).
const dateText = seconds => seconds ? new Date(seconds * 1000).toLocaleString('es', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const EVENTS = { entry: 'Entrada', 'key-accepted': 'Clave aceptada (falta la llave)', 'key-refused': 'Clave rechazada', 'passkey-refused': 'Llave rechazada', 'passkey-register': 'Llave registrada', 'passkey-remove': 'Llave quitada',
  'action-proved': 'Acción confirmada con la llave', 'action-refused': 'Acción sin confirmar', 'action-passkey-refused': 'Llave rechazada para una acción', 'codekey-refused': 'CodeKey rechazada' };

export default function SecurityView() {
  const [state, setState] = useState<Record<string, any>>({ status: 'loading' });
  const [audit, setAudit] = useState(null);
  const [label, setLabel] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try {
      const [keys, log] = await Promise.all([adminDeviceCall('passkeys'), adminDeviceCall('audit')]);
      setState({ status: 'ready', ...keys }); setAudit(log);
    } catch (e) { if (e.status === 403) { window.location.assign('/'); return; } setState({ status: 'error', error: e.message }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add(event) {
    event.preventDefault();
    setBusy('add'); setError(''); setNotice('');
    try {
      const done = await registerPasskey(label.trim());
      if (done.reenter) { setNotice('Llave registrada. Desde ahora entrar pide tu clave y esta llave: vuelve a entrar con las dos.'); setTimeout(() => window.location.assign('/'), 2600); return; }
      setLabel(''); setNotice('Llave registrada.'); await load();
    } catch (e) { setError(e.message); }
    setBusy('');
  }
  async function remove(key) {
    setBusy(key.id); setError(''); setNotice('');
    try {
      const token = await actionProof('passkey-remove', key.id);
      await adminDeviceCall('passkey-remove', { id: key.id }, token ? { 'X-Hashcod-Admin-Action': token } : {});
      setNotice(`«${key.label}» quitada.`); await load();
    } catch (e) { setError(e.message); }
    setBusy('');
  }

  if (state.status === 'loading') return <div className="hadm-sub-stack"><section className="hadm-card hadm-sub-card"><p className="hadm-note" role="status">Cargando…</p></section></div>;
  if (state.status === 'error') return <div className="hadm-sub-stack"><section className="hadm-card hadm-sub-card"><p className="hadm-error-text" role="alert">{state.error}</p><button type="button" className="hadm-btn" onClick={load}>Reintentar</button></section></div>;
  const keys = state.passkeys || [], supported = passkeysSupported();
  return <div className="hadm-sub-stack hsec">
    <section className="hadm-card hadm-sub-card" aria-labelledby="hsec-h">
      <h2 id="hsec-h" className="hadm-sub-title">Entrada de administrador</h2>
      <p className={`hsec-state${state.dual ? ' is-on' : ''}`} role="status">
        <i aria-hidden="true" />{state.disabled ? 'Doble prueba desactivada en el servidor (HASHCOD_ADMIN_DUAL=off)' : state.dual ? 'Doble prueba activa: clave ML-DSA-87 + llave de hardware' : 'Solo la clave ML-DSA-87 (registra una llave de hardware para exigir las dos)'}
      </p>
      <p className="hadm-note">Dos pruebas de familias matemáticas distintas: tu firma ML-DSA-87 (retículos, resistente a ordenadores cuánticos) y una llave de hardware WebAuthn (curva elíptica P-256) cuya clave no sale del dispositivo y solo responde a este dominio. Con una llave registrada, eliminar cuentas, asignar o quitar Premium+ y quitar llaves pide además tocar la llave para esa acción concreta.</p>
      {keys.length > 0 ? <ul className="hsec-keys">{keys.map(key => <li key={key.id}>
        <div><b>{key.label}</b><span>Registrada {dateText(key.createdAt)} · último uso {dateText(key.lastUsedAt)}</span></div>
        <button type="button" className="hadm-btn" disabled={!!busy} onClick={() => remove(key)}>{busy === key.id ? 'Toca tu llave…' : 'Quitar'}</button>
      </li>)}</ul> : <p className="hadm-note hsec-empty">Aún no hay llaves de hardware registradas.</p>}
      {keys.length === 1 && <p className="hadm-note hsec-warn">Registra una segunda llave de respaldo: si pierdes la única, solo podrás volver a entrar desactivando la doble prueba en las variables del servidor.</p>}
      {state.via === 'codekey' ? <p className="hadm-note hsec-warn">Entraste con la CodeKey. Para registrar una llave entra con tu clave de administrador.</p>
        : !supported ? <p className="hadm-error-text">Este navegador no admite llaves de hardware (WebAuthn).</p>
        : keys.length < (state.max || 5) && <form className="hsec-add" onSubmit={add}>
          <label htmlFor="hsec-label">Nombre de la llave</label>
          <input id="hsec-label" value={label} onChange={e => setLabel(e.target.value)} maxLength={40} placeholder="YubiKey del escritorio" autoComplete="off" disabled={!!busy} />
          <button type="submit" className="hadm-btn hsec-primary" disabled={!!busy}>{busy === 'add' ? 'Toca tu llave…' : 'Registrar llave de hardware'}</button>
        </form>}
      {notice && <p className="hadm-note hsec-ok" role="status">{notice}</p>}
      {error && <p className="hadm-error-text" role="alert">{error}</p>}
    </section>
    {audit && <section className="hadm-card hadm-sub-card" aria-labelledby="hsec-log">
      <h2 id="hsec-log" className="hadm-sub-title">Registro encadenado</h2>
      <p className={`hsec-state${audit.chain.ok ? ' is-on' : ' is-bad'}`} role="status"><i aria-hidden="true" />{audit.chain.ok ? `Cadena íntegra · ${audit.chain.count} registros` : `Cadena rota en el registro ${audit.chain.brokenAt}: alguien lo modificó o borró`}</p>
      <p className="hadm-note">Cada registro incluye el hash SHA-256 del anterior y un sello HMAC: cambiar o borrar uno rompe todos los siguientes. Cabeza de la cadena: <code>{String(audit.chain.head).slice(0, 24)}…</code></p>
      <div className="hsec-table" role="table" aria-label="Últimos registros">
        {audit.entries.map(entry => <div role="row" key={entry.seq}><span role="cell">#{entry.seq}</span><span role="cell">{dateText(entry.at)}</span><span role="cell">{EVENTS[entry.event] || entry.event}{entry.data?.action ? ` · ${entry.data.action}` : ''}{entry.data?.via ? ` · ${entry.data.via}` : ''}</span><code role="cell">{entry.hash}</code></div>)}
      </div>
    </section>}
  </div>;
}
