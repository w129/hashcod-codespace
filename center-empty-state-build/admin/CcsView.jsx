import React, { useEffect, useRef, useState } from 'react';

// Terminal del programa CCS (tools/ccs/#!prcom.py) y las páginas que publica en /ipv6/{dirección}.
// El servidor IPv6 no abre un puerto: queda en el dominio, debajo del MCSI y con OpencriptG. docs/CCS_IPV6_ADMIN.md.

export default function CcsView() {
  const [lines, setLines] = useState([]);
  const [cmd, setCmd] = useState('');
  const [busy, setBusy] = useState(false);
  const [servers, setServers] = useState([]);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const log = useRef(null);
  const input = useRef(null);

  const apply = data => {
    if (Array.isArray(data.servers)) {
      setServers(data.servers);
      if (!preview && data.servers[0]?.path) setPreview(data.servers[0].path);
    }
  };

  useEffect(() => {
    let gone = false;
    fetch('/api/admin/ccs', { credentials: 'same-origin', cache: 'no-store' })
      .then(r => r.json().then(data => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (gone) return;
        if (!ok || !data.ok) { setError(data.error || 'No se pudo leer CCS.'); return; }
        apply(data);
      })
      .catch(() => { if (!gone) setError('No se pudo contactar con la terminal CCS.'); });
    return () => { gone = true; };
  }, []);

  useEffect(() => {
    const node = log.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [lines, busy]);

  async function run(event) {
    event.preventDefault();
    const line = cmd.trim();
    if (!line || busy) return;
    setCmd('');
    setError('');
    setBusy(true);
    setLines(list => [...list, { kind: 'in', text: line }]);
    try {
      const response = await fetch('/api/admin/ccs', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ command: line }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'La terminal no respondió.');
      setLines(list => [...list, { kind: 'out', text: data.output || '(sin salida)' }]);
      apply(data);
      const fresh = Array.isArray(data.servers) ? data.servers[0]?.path : '';
      if (fresh && /^(?:ipv6|coffee)\s+/i.test(line)) setPreview(fresh);
    } catch (err) {
      const message = err?.message || 'No se pudo ejecutar el comando.';
      setError(message);
      setLines(list => [...list, { kind: 'err', text: message }]);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  return <section className="hadm-ccs" aria-label="CCS">
    <header className="hadm-ccs-bar">
      <div className="hadm-ccs-title">
        <span>CCS authorized to issue · created by</span>
        <svg className="hadm-ccs-mark" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2.5 1.75h19c.83 0 1.5.67 1.5 1.5V16c0 .83-.67 1.5-1.5 1.5h-3.15V16h2.65c.28 0 .5-.22.5-.5V3.75c0-.28-.22-.5-.5-.5H3c-.28 0-.5.22-.5.5V15.5c0 .28.22.5.5.5h2.65v1.5H2.5c-.83 0-1.5-.67-1.5-1.5V3.25c0-.83.67-1.5 1.5-1.5Z" fill="currentColor"/>
          <path d="M11.38 13.38 6.18 20.9c-.38.55.02 1.3.68 1.3h10.28c.66 0 1.06-.75.68-1.3l-5.2-7.52a.75.75 0 0 0-1.24 0Z" fill="currentColor"/>
        </svg>
      </div>
      {preview ? <a className="hadm-ccs-btn" href={preview} target="_blank" rel="noopener">Abrir la página</a> : null}
    </header>
    <div className="hadm-ccs-body">
      <div className="hadm-ccs-term">
        <div className="hadm-ccs-log" ref={log} role="log" aria-live="polite" aria-relevant="additions">
          {lines.length === 0 ? <p className="hadm-ccs-hint">Pega la URL de un repositorio y pulsa Enter. Luego publica un commit con <code>ipv6 #1</code>. La página queda en el dominio, debajo del MCSI.</p> : null}
          {lines.map((line, i) => <pre key={i} className={`hadm-ccs-line hadm-ccs-line--${line.kind}`}>{line.kind === 'in' ? `#!ccs> ${line.text}` : line.text}</pre>)}
          {busy ? <p className="hadm-ccs-hint" role="status">Ejecutando…</p> : null}
        </div>
        <form className="hadm-ccs-form" onSubmit={run}>
          <label className="hadm-ccs-prompt" htmlFor="ccs-command">#!ccs&gt;</label>
          <input id="ccs-command" ref={input} value={cmd} disabled={busy} autoComplete="off" spellCheck={false} aria-label="Comando de la terminal CCS" onChange={e => setCmd(e.target.value)} />
          <button type="submit" className="hadm-ccs-btn" disabled={busy || cmd.trim() === ''}>Ejecutar</button>
        </form>
        {error ? <p className="hadm-ccs-error" role="alert">{error}</p> : null}
        {servers.length > 0 ? <ul className="hadm-ccs-list" aria-label="Servidores IPv6 publicados">
          {servers.map(server => <li key={server.ipv6}>
            <button type="button" className="hadm-ccs-server" aria-current={preview === server.path ? 'true' : undefined} onClick={() => setPreview(server.path)}>
              <code>{server.ipv6}</code>
              <small>{server.repo ? `${server.repo} · ` : ''}{server.subject}</small>
            </button>
          </li>)}
        </ul> : null}
      </div>
      <div className="hadm-ccs-preview">
        {preview
          ? <iframe className="hadm-ccs-frame" src={preview} title="Página IPv6" />
          : <p className="hadm-ccs-empty">La página del commit aparece aquí cuando publicas un servidor con <code>ipv6 #1</code>.</p>}
      </div>
    </div>
  </section>;
}
