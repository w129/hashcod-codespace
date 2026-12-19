import React from 'react';
import './ussd-access.css';

/*
 * «Acceso USSD», justo debajo de «Tu límite» (docs/USSD.md): la cuenta vincula su teléfono y un PIN de 4 dígitos; después, al marcar el
 * código de la operadora (USSD_SHORTCODE, p. ej. *1290#), consulta su límite y su gasto RaaS real del mes sin internet. El webhook es
 * POST /ussd (platform-ussd-lib.php), y también por SMS a SMS_NUMBER (POST /sms, platform-sms-lib.php); aquí solo se vincula, se cambia el PIN o se desvincula. Sin simulador de teléfono.
 * Misma tarjeta que «Tu límite» (amount-pad.css: blanca, borde #e5e5e5, radio 12, botón negro de 40px). Estados de formulario y
 * confirmación en dos pasos al estilo de los bloques de Watermelon UI (MIT), con los tokens de la columna.
 */
const API = '/api/ussd';
const HEADERS = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

async function call(path: string, method = 'GET', body?: any) {
  const r = await fetch(API + path, { method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { ...HEADERS, 'Content-Type': 'application/json' } : HEADERS, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.ok) {
    const err: any = new Error(data?.error || 'El acceso USSD no respondió. Intenta de nuevo.');
    err.code = data?.code || ''; err.shortcode = data?.shortcode ?? null; err.sms = data?.sms ?? null;
    throw err;
  }
  if (typeof data.linked !== 'boolean') throw new Error('El acceso USSD no respondió. Intenta de nuevo.');
  return data;
}

const when = t => t ? new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t * 1000) : '';
const cleanPhone = v => v.replace(/[^\d+\s()-]/g, '').slice(0, 20);
const validPhone = v => /^\+[1-9]\d{7,14}$/.test(v.replace(/[\s().-]/g, '').replace(/^00/, '+'));

function SignalIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="6" y="2.75" width="12" height="18.5" rx="2.5" />
    <path d="M10.5 18h3" />
    <path d="M9.5 9.25a3.5 3.5 0 0 1 5 0M8 7.5a5.75 5.75 0 0 1 8 0" />
    <circle cx="12" cy="11.5" r=".9" fill="currentColor" stroke="none" />
  </svg>;
}

export default function UssdAccess() {
  const [state, setState] = React.useState<any>({ phase: 'loading' });   // loading | session | error | ready
  const [cfg, setCfg] = React.useState(null);
  const [mode, setMode] = React.useState('view');                  // view | pin | confirm
  const [phone, setPhone] = React.useState('');
  const [pin, setPin] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState(null);                    // {tone, text}
  const pinRef = React.useRef(null);

  const load = React.useCallback(() => {
    setState({ phase: 'loading' });
    call('/config').then(d => { setCfg(d); setState({ phase: 'ready' }); })
      .catch(e => setState(e.code === 'session' ? { phase: 'session', shortcode: e.shortcode, sms: e.sms } : { phase: 'error', text: e.message }));
  }, []);
  React.useEffect(() => { load(); }, [load]);

  const linked = cfg?.linked;
  const needPhone = !linked;
  const ready = pin.length === 4 && (!needPhone || validPhone(phone));

  async function save(e) {
    e.preventDefault();
    if (busy) return;
    if (needPhone && !validPhone(phone)) { setNote({ tone: 'bad', text: 'Escribe el número en formato internacional, por ejemplo +18095551234.' }); return; }
    if (!/^\d{4}$/.test(pin)) { setNote({ tone: 'bad', text: 'El PIN son exactamente 4 dígitos.' }); pinRef.current?.focus(); return; }
    setBusy(true); setNote(null);
    try {
      const d = await call('/vincular', 'POST', needPhone ? { phone, pin } : { pin });
      setCfg(d); setMode('view'); setPin(''); setPhone('');
      setNote({ tone: 'ok', text: linked ? 'PIN actualizado.' : `Listo: ${d.phone} vinculado.` });
    } catch (err) { setNote({ tone: 'bad', text: err.message }); }
    finally { setBusy(false); }
  }

  async function unlink() {
    if (busy) return;
    setBusy(true); setNote(null);
    try { const d = await call('/vincular', 'DELETE'); setCfg(d); setMode('view'); setNote({ tone: 'ok', text: 'Teléfono desvinculado.' }); }
    catch (err) { setNote({ tone: 'bad', text: err.message }); }
    finally { setBusy(false); }
  }

  const shortcode = cfg?.shortcode ?? state.shortcode ?? null;
  const sms = cfg?.sms ?? state.sms ?? null;   // consulta por SMS con número propio (platform-sms-lib.php)
  const sub = shortcode ? `Marca ${shortcode} desde tu teléfono` : sms ? `Envía un SMS al ${sms}` : 'Código USSD pendiente de la operadora';
  const status = !cfg ? null : cfg.locked ? 'locked' : linked ? 'linked' : 'unlinked';

  return (
    <section id="d5FirstScreenUssd" className="v-calendar-example v-ussd" aria-label="Acceso USSD" data-testid="ussd-card">
      <span className="v-calendar-example__eyebrow">Acceso USSD</span>
      <div className="v-ussd__card" data-state={state.phase}>
        <div className="v-ussd__head">
          <span className="v-ussd__icon"><SignalIcon /></span>
          <div className="v-ussd__who">
            <strong>Consulta sin internet</strong>
            <p data-testid="ussd-shortcode">{sub}</p>
          </div>
        </div>

        {state.phase === 'loading' && <p className="v-ussd__note" role="status">Cargando…</p>}
        {state.phase === 'session' && <p className="v-ussd__note" data-testid="ussd-session">Entra a tu cuenta para vincular tu teléfono y consultar tu gasto sin internet.</p>}
        {state.phase === 'error' && <div className="v-ussd__retry" role="alert"><p>{state.text}</p><button type="button" onClick={load}>Reintentar</button></div>}

        {state.phase === 'ready' && <>
          <div className="v-ussd__status" data-status={status} data-testid="ussd-status">
            <span aria-hidden="true" />
            {status === 'linked' && <>Vinculado · <b data-testid="ussd-phone">{cfg.phone}</b></>}
            {status === 'locked' && <>Bloqueado · <b>{cfg.phone}</b></>}
            {status === 'unlinked' && 'No vinculado'}
          </div>
          {status === 'locked' && <p className="v-ussd__note" data-tone="bad">5 PIN incorrectos. Pon un PIN nuevo para volver a entrar.</p>}
          {linked && cfg.usedAt && mode === 'view' && <p className="v-ussd__note">Última consulta: {when(cfg.usedAt)}</p>}
          {status === 'linked' && mode === 'view' && shortcode && <p className="v-ussd__how">Marca <b>{shortcode}</b>, escribe tu PIN y elige: 1 límite, 2 gasto, 3 resumen.</p>}
          {status === 'linked' && mode === 'view' && sms && <p className="v-ussd__how" data-testid="ussd-sms">{shortcode ? 'O envía' : 'Envía'} un SMS al <b>{sms}</b> con tu PIN y la opción, por ejemplo «PIN 3». Funciona en cualquier teléfono, sin internet.</p>}

          {(!linked || mode === 'pin' || status === 'locked') && mode !== 'confirm' &&
            <form className="v-ussd__form" onSubmit={save} noValidate>
              {needPhone && <label className="v-ussd__field">
                <span>Teléfono</span>
                <input type="tel" inputMode="tel" autoComplete="tel" placeholder="+18095551234" value={phone} maxLength={20}
                  onChange={e => setPhone(cleanPhone(e.target.value))} aria-invalid={phone !== '' && !validPhone(phone)} data-testid="ussd-phone-input" />
              </label>}
              <label className="v-ussd__field">
                <span>{linked ? 'PIN nuevo' : 'PIN de 4 dígitos'}</span>
                <input ref={pinRef} type="password" inputMode="numeric" autoComplete="new-password" placeholder="••••" value={pin} maxLength={4}
                  pattern="\d{4}" onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} data-testid="ussd-pin-input" />
              </label>
              <button type="submit" className="v-ussd__save" data-state={busy ? 'busy' : ready ? 'ready' : 'empty'} aria-busy={busy} data-testid="ussd-save">
                {busy ? 'Guardando…' : linked ? 'Guardar PIN nuevo' : 'Vincular teléfono'}
              </button>
              {linked && status !== 'locked' && <button type="button" className="v-ussd__link" onClick={() => { setMode('view'); setPin(''); setNote(null); }}>Cancelar</button>}
            </form>}

          {linked && mode === 'view' && status !== 'locked' && <div className="v-ussd__actions">
            <button type="button" className="v-ussd__secondary" onClick={() => { setMode('pin'); setNote(null); }} data-testid="ussd-change-pin">Cambiar PIN</button>
            <button type="button" className="v-ussd__link" onClick={() => { setMode('confirm'); setNote(null); }} data-testid="ussd-unlink">Desvincular</button>
          </div>}
          {linked && status === 'locked' && mode !== 'confirm' && <button type="button" className="v-ussd__link" onClick={() => setMode('confirm')} data-testid="ussd-unlink">Desvincular</button>}

          {mode === 'confirm' && <div className="v-ussd__confirm" role="group" aria-label="Confirmar">
            <p>¿Desvincular {cfg.phone}? Ese número ya no podrá consultar tu cuenta.</p>
            <div>
              <button type="button" className="v-ussd__danger" onClick={unlink} disabled={busy} data-testid="ussd-unlink-confirm">{busy ? 'Desvinculando…' : 'Sí, desvincular'}</button>
              <button type="button" className="v-ussd__link" onClick={() => setMode('view')}>Cancelar</button>
            </div>
          </div>}
        </>}

        <p className="v-ussd__note" role="status" aria-live="polite" data-tone={note?.tone} data-testid="ussd-note">{note?.text ?? ''}</p>
      </div>
    </section>
  );
}
