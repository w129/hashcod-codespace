// Conectar gitdock.exe con la bóveda de la cuenta: crear el token (se ve una sola vez), los comandos de PowerShell ya rellenados,
// y la lista de tokens con «Revocar». La usan la ventanita de la barra y la ventana grande de GitDock.
import React from 'react';
import { ago, CopyButton } from './shared';

/** d: la vista de /api/gitdock; act(key, body, after): hace la acción y refresca la vista; busy: la acción en curso. */
export default function Connect({ d, busy, act, onToast, headingId = 'hgd-s3', title = 'Conectar gitdock.exe' }) {
  const [created, setCreated] = React.useState(null);   // { id, token, label } recién creado: solo se ve ahora
  const [label, setLabel] = React.useState('');
  const cmdToken = created?.token || '<tu-token>';
  const commands = [
    '$env:PYTHONPATH = "services\\python-ingestor"',
    `python -m ingestor sync-config --db data\\local_sync.db --url "${d.url}" --token "${cmdToken}"`,
    'python -m ingestor sync-once --db data\\local_sync.db',
    'python -m ingestor tui --db data\\local_sync.db',
  ].join('\n');
  return <section className="hgd-sec" aria-labelledby={headingId}>
    <h3 id={headingId}>{title}</h3>
    {created && <div className="hgd-secret" data-gitdock="token">
      <p><b>Tu token «{created.label}».</b> Cópialo ahora: por seguridad no se vuelve a mostrar.</p>
      <div className="hgd-secret-row"><code>{created.token}</code><CopyButton text={created.token} /></div>
    </div>}
    <ol className="hgd-steps">
      <li>{created || d.tokens.length ? 'Usa tu token en gitdock.exe' : 'Crea un token para tu equipo'}</li>
      <li>En la carpeta de gitdock, en PowerShell:</li>
    </ol>
    <div className="hgd-cmd"><pre data-gitdock="commands">{commands}</pre><CopyButton text={commands} label="Copiar comandos" /></div>
    <p className="hgd-hint">Dirección: <code>{d.url}</code> · en vivo por <code>{d.url.replace(/^https:/, 'wss:')}/api/ws</code></p>
    {d.tokens.length > 0 && <ul className="hgd-list hgd-tokens">
      {d.tokens.map(t => <li key={t.id} className="hgd-item">
        <span className="hgd-item-main"><b>{t.label}</b><small><code>{t.prefix}…</code> · {t.lastUsed ? `usado ${ago(t.lastUsed)}` : 'sin usar todavía'}</small></span>
        <span className="hgd-item-actions"><button type="button" className="hgd-btn hgd-btn--ghost" disabled={Boolean(busy)}
          onClick={() => act('revoke:' + t.id, { action: 'revoke-token', id: t.id }, () => { if (created && created.id === t.id) setCreated(null); onToast?.(`Token «${t.label}» revocado: ese equipo ya no entra.`); })}>
          {busy === 'revoke:' + t.id ? 'Revocando…' : 'Revocar'}</button></span>
      </li>)}
    </ul>}
    {d.tokens.length < d.limits.tokens
      ? <form className="hgd-new" onSubmit={e => { e.preventDefault(); act('token', { action: 'create-token', label: label.trim() || `Equipo ${d.tokens.length + 1}` }, x => { setCreated(x.created); setLabel(''); }); }}>
        <input className="hgd-input" value={label} maxLength={60} onChange={e => setLabel(e.target.value)} placeholder={`Nombre del equipo (Equipo ${d.tokens.length + 1})`} aria-label="Nombre del equipo para el token" />
        <button type="submit" className="hgd-btn" data-gitdock="create-token" disabled={Boolean(busy)} aria-busy={busy === 'token'}>{busy === 'token' ? 'Creando…' : 'Crear token'}</button>
      </form>
      : <p className="hgd-hint">Ya tienes {d.limits.tokens} tokens: revoca uno que no uses para crear otro.</p>}
  </section>;
}
