import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

// Mode B (docs/PROYECTOS-TOKENIZADOS-ALOJADOS.md step 6): link one of the account's «Mis servidores» to this constancia,
// for projects that need a backend. The verification page then shows it as «Servidor del titular» — declared by the
// owner, not covered by the constancia's hashes. Row + status-pill pattern adapted from Beautiful UI, select + action
// from Watermelon UI's form blocks, on the .htk-shell / .hst tokens.
const API = '/api/constancia/mine/servers';

async function call(options?: RequestInit) {
  const response = await fetch(API, { credentials: 'same-origin', ...options }).catch(() => null);
  const data = response ? await response.json().catch(() => ({})) : {};
  return { status: response ? response.status : 0, data };
}

export default function SealServerLink({ item }) {
  const [state, setState] = useState({ status: 'loading', servers: [], links: {}, publishing: true, error: '' });
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const selectId = useId();
  useEffect(() => () => { alive.current = false; }, []);
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: 'loading', error: '' }));
    const { data } = await call();
    if (!alive.current) return;
    if (!data.ok) { setState(s => ({ ...s, status: 'error', error: data.error || 'No se pudieron leer tus servidores.' })); return; }
    setState({ status: 'ok', servers: data.servers, links: data.links || {}, publishing: data.publishing !== false, error: '' });
  }, []);
  useEffect(() => { load(); }, [load]);

  async function act(action) {
    setBusy(true); setError('');
    const { data } = await call({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, number: item.number, server: choice }) });
    if (!alive.current) return;
    setBusy(false);
    if (!data.ok) { setError(data.error || 'No se pudo completar la acción.'); return; }
    setState({ status: 'ok', servers: data.servers, links: data.links || {}, publishing: data.publishing !== false, error: '' });
    setChoice('');
  }

  const linkedId = state.links[item.number];
  const linked = state.servers.find(s => s.id === linkedId);
  const free = state.servers.filter(s => !s.linkedTo || s.linkedTo === item.number);
  if (item.status !== 'vigente') return null;
  return <section className="hst-server" aria-labelledby="hst-server-title" aria-busy={state.status === 'loading'}>
    <h3 id="hst-server-title" className="hst-project-h">Servidor en vivo <small className="htk-muted">opcional</small></h3>
    <p className="htk-muted">Si tu proyecto necesita backend, base de datos o cookies, vincula uno de tus servidores de «Mis servidores». La verificación lo mostrará como <b>servidor declarado por ti</b>: la constancia certifica la obra registrada, no lo que ese servidor sirva después.</p>
    {state.status === 'loading' && <div className="hst-server-row hst-server-row--skeleton" aria-hidden="true"><span /><span /></div>}
    {state.status === 'error' && <p className="htk-error" role="alert">{state.error} <button type="button" className="htk-button" onClick={load}>Reintentar</button></p>}
    {state.status === 'ok' && linked && <div className="hst-server-row">
      <div><b>{linked.name}</b> <span className={`hst-badge${linked.online ? '' : ' hst-badge--draft'}`}>{linked.online ? 'En línea' : 'Desconectado'}</span>
        {linked.address && <a className="hst-project-url hst-mono" href={linked.address} target="_blank" rel="noreferrer">{linked.address.replace(/^https:\/\//, '')}</a>}
        {!linked.public && <small className="hst-server-warn">Es privado: no aparecerá en la verificación hasta que lo hagas público en «Mis servidores».</small>}</div>
      <button type="button" className="htk-button" disabled={busy} onClick={() => act('unlink')}>{busy ? 'Desvinculando…' : 'Desvincular'}</button>
    </div>}
    {state.status === 'ok' && !linked && (state.servers.length === 0
      ? <div className="hst-empty"><b>Aún no tienes servidores</b><p className="htk-muted">Conecta uno desde «Mis servidores» y vuelve aquí para vincularlo.</p></div>
      : <div className="hst-server-pick">
          <label htmlFor={selectId}>Servidor</label>
          <select id={selectId} value={choice} onChange={event => setChoice(event.target.value)}>
            <option value="">Elige uno de tus servidores</option>
            {state.servers.map(s => <option key={s.id} value={s.id} disabled={!free.includes(s)}>
              {`${s.name} · s${s.number}${s.online ? ' · en línea' : ''}${s.public ? '' : ' · privado'}${s.linkedTo && s.linkedTo !== item.number ? ` · vinculado a ${s.linkedTo}` : ''}`}</option>)}
          </select>
          <button type="button" className="htk-button htk-button--primary" disabled={busy || !choice} onClick={() => act('link')}>{busy ? 'Vinculando…' : 'Vincular'}</button>
        </div>)}
    {state.status === 'ok' && !state.publishing && <small className="htk-muted">Las direcciones https de los servidores aún no están activas en la plataforma.</small>}
    {error && <p className="htk-error" role="alert">{error}</p>}
  </section>;
}
