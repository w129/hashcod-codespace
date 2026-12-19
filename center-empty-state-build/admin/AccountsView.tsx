import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { fetchWithActionProof } from './adminPasskey';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Checkbox, CheckboxIndicator } from '../animate-ui/checkbox';
import { Highlight, HighlightItem } from '../animate-ui/highlight';

// Usuarios > Cuentas: every registered account, newest first (stack order), with the two administrator actions. Passwords are never shown:
// the platform keeps only a bcrypt hash that nobody (not even the server) can read back. Data: GET /api/admin/accounts, POST /api/admin/account-delete.

const PAGE = 50;
const PROVIDER_LABEL = { email: 'Correo', github: 'GitHub', google: 'Google', discord: 'Discord' };
const dateText = seconds => (seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// The two icon buttons the owner supplied (filled glyphs).
const TrashIcon = () => <svg width="18" height="18" viewBox="0 0 30 30" fill="currentColor" aria-hidden="true" focusable="false"><path d="M 13 3 A 1.0001 1.0001 0 0 0 11.986328 4 L 6 4 A 1.0001 1.0001 0 1 0 6 6 L 24 6 A 1.0001 1.0001 0 1 0 24 4 L 18.013672 4 A 1.0001 1.0001 0 0 0 17 3 L 13 3 z M 6 8 L 6 24 C 6 25.105 6.895 26 8 26 L 22 26 C 23.105 26 24 25.105 24 24 L 24 8 L 6 8 z" /></svg>;
const EnterIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M 5 3 C 3.9069372 3 3 3.9069372 3 5 L 3 11 L 3 13 L 3 19 C 3 20.093063 3.9069372 21 5 21 L 19 21 C 20.093063 21 21 20.093063 21 19 L 21 5 C 21 3.9069372 20.093063 3 19 3 L 5 3 z M 5 5 L 19 5 L 19 19 L 5 19 L 5 13 L 11.585938 13 L 9.2929688 15.292969 L 10.707031 16.707031 L 15.414062 12 L 10.707031 7.2929688 L 9.2929688 8.7070312 L 11.585938 11 L 5 11 L 5 5 z" /></svg>;
const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;

function useAccounts() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/accounts', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer las cuentas.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer las cuentas.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load] as const;
}

// Plain accessible modal (role=dialog, Esc, focus kept inside, focus restored). Radix's Dialog injects an inline <style> for its scroll lock, which the page's strict
// CSP (style-src 'self') refuses, so the dialog is built here with motion + the Animate UI checkbox.
function DeleteDialog({ account, onClose, onDeleted }) {
  const reduce = useReducedMotion();
  const id = useId();
  const box = React.useRef(null);
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    box.current?.querySelector('button, input')?.focus();
    const onKey = event => {
      if (event.key === 'Escape' && !busy) { onClose(); return; }
      if (event.key !== 'Tab' || !box.current) return;
      const nodes = [...box.current.querySelectorAll('button:not(:disabled), input')];
      if (!nodes.length) return;
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, [busy, onClose]);
  async function confirm() {
    setBusy(true); setError('');
    try {
      const response = await fetchWithActionProof('/api/admin/account-delete', { id: account.id, email: account.email }, 'account-delete', account.id);   // with dual entry: touch the passkey for this account
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo eliminar la cuenta.');
      onDeleted(account);
    } catch (e) { setError(e?.message || 'No se pudo eliminar la cuenta.'); setBusy(false); }
  }
  return <motion.div className="hadm-overlay" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <motion.div ref={box} className="hadm-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}
      initial={reduce ? false : { opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 30 }}>
      <h2 id={`${id}-t`} className="hadm-dialog-title">Eliminar cuenta</h2>
      <p id={`${id}-d`} className="hadm-dialog-text">Vas a eliminar esta cuenta para siempre. Su dueño ya no podrá entrar y la acción no se puede deshacer.</p>
      <p className="hadm-dialog-account">{account.email}</p>
      <label className="hadm-confirm">
        <Checkbox checked={sure} onCheckedChange={v => setSure(v === true)} className="hadm-check" aria-label="Entiendo que no se puede deshacer"><CheckboxIndicator className="hadm-check-mark" /></Checkbox>
        Entiendo que no se puede deshacer
      </label>
      <p className="hadm-error-text" role="alert">{error}</p>
      <div className="hadm-dialog-actions">
        <button type="button" className="hadm-btn hadm-btn--danger" onClick={confirm} disabled={!sure || busy}>{busy ? 'Eliminando…' : 'Eliminar cuenta'}</button>
        <button type="button" className="hadm-btn" onClick={onClose} disabled={busy}>Cancelar</button>
      </div>
    </motion.div>
  </motion.div>;
}

export default function AccountsView() {
  const reduce = useReducedMotion();
  const [state, load] = useAccounts();
  const [query, setQuery] = useState(''), [shown, setShown] = useState(PAGE), [target, setTarget] = useState(null), [notice, setNotice] = useState('');
  const accounts = state.data?.accounts || [];
  const filtered = useMemo(() => { const q = query.trim().toLowerCase(); return q ? accounts.filter(a => a.email.toLowerCase().includes(q)) : accounts; }, [accounts, query]);
  const visible = filtered.slice(0, shown);
  const searchId = useId();

  function removed(account) {
    setTarget(null);
    setNotice(`Cuenta eliminada: ${account.email}`);
    load();
  }

  return <div className="hadm-grid hadm-accounts">
    <section className="hadm-card hadm-accounts-card" aria-labelledby={`${searchId}-title`}>
      <header className="hadm-card-head hadm-accounts-head">
        <div>
          <h2 id={`${searchId}-title`}>Cuentas</h2>
          <p className="hadm-note">{state.data ? `${state.data.total.toLocaleString('es')} registradas · las más recientes primero` : 'Leyendo las cuentas…'}</p>
        </div>
        <div className="hadm-accounts-tools">
          <label className="hadm-search" htmlFor={searchId}><SearchIcon /><input id={searchId} type="search" placeholder="Buscar por correo" value={query} autoComplete="off" onChange={e => { setQuery(e.target.value); setShown(PAGE); }} /></label>
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar cuentas" title="Actualizar" onClick={load} disabled={state.status === 'loading' || state.status === 'refreshing'}><RefreshIcon /></button>
        </div>
      </header>
      <p className="hadm-password-note">Las contraseñas no se pueden mostrar: la plataforma guarda solo un hash que nadie puede leer. Para ayudar a una persona, entra a su cuenta o pídele que use «¿Olvidaste tu contraseña?».</p>
      {notice && <p className="hadm-notice" role="status">{notice}</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <p className="hadm-note">Cargando…</p>}
      {state.data && filtered.length === 0 && <p className="hadm-note">{query ? 'Ninguna cuenta coincide con la búsqueda.' : 'Todavía no hay cuentas registradas.'}</p>}
      <Highlight hover mode="parent" controlledItems className="hadm-menu-hl" containerClassName="hadm-acct-list">
        {visible.map((a, i) => <HighlightItem key={a.id} value={a.id}>
          <motion.div className="hadm-acct" data-testid="account-row" initial={reduce || i > 12 ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * 0.025, duration: 0.2 }}>
            <span className="hadm-acct-avatar" aria-hidden="true">{(a.email[0] || '?').toUpperCase()}</span>
            <span className="hadm-acct-main">
              <span className="hadm-acct-email">{a.email || '(sin correo)'}</span>
              <span className="hadm-acct-meta">
                <span className="hadm-tag">{PROVIDER_LABEL[a.provider] || a.provider}</span>
                <span className={`hadm-tag${a.confirmed ? '' : ' hadm-tag--warn'}`}>{a.confirmed ? 'confirmada' : 'sin confirmar'}</span>
                {a.banned && <span className="hadm-tag hadm-tag--dark">suspendida</span>}
                <span>creada {dateText(a.createdAt)}</span>
                <span>último acceso {dateText(a.lastSignIn)}</span>
              </span>
            </span>
            <span className="hadm-acct-actions">
              <button type="button" className="hadm-act" aria-label={`Eliminar la cuenta ${a.email}`} title="Eliminar cuenta" onClick={() => { setNotice(''); setTarget(a); }}><TrashIcon /></button>
              <button type="button" className="hadm-act" aria-label={`Entrar a la cuenta ${a.email} (aún no disponible)`} title="Entrar a la cuenta: aún no disponible, falta tu autorización" disabled><EnterIcon /></button>
            </span>
          </motion.div>
        </HighlightItem>)}
      </Highlight>
      {filtered.length > shown && <button type="button" className="hadm-btn hadm-more" onClick={() => setShown(n => n + PAGE)}>Mostrar más ({filtered.length - shown})</button>}
      {state.data?.truncated && <p className="hadm-note">Se muestran solo las cuentas más recientes de las primeras 20.000.</p>}
    </section>
    <AnimatePresence>{target && <DeleteDialog account={target} onClose={() => setTarget(null)} onDeleted={removed} />}</AnimatePresence>
  </div>;
}
