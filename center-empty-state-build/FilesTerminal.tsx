// «Terminal» de Files: tus archivos desde el cmd con un comando npm (hashcod-files, servido por la propia plataforma). Va debajo del
// panel Files y antes de «Ver planes de Hashcod Pro». Solo con sesión; los tokens son de la cuenta y el comando solo ve sus archivos.
// Diseño derivado de NpmBadge de jalco-ui (ui.justinlevine.me, MIT): la píldora en fila (icono npm | paquete | versión | dato) y la
// tarjeta; con el CodeBlockCommand de la plataforma para el comando. Colores, espaciado y textos de la plataforma, en español.
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Link2, ShieldCheck, Terminal, Trash2, X } from 'lucide-react';
import './files-terminal.css';

const NPM_PATH = 'M0 256V0h256v256H0zm26-230v204h102V52h51v178h51V26H26z';   // icono de npm de NpmBadge (jalco-ui)
const call = (method: string, body?: Record<string, any>): Promise<{ status: number; data: any }> => fetch('/api/files-cli' + (method === 'GET' ? '?action=status' : ''), {
  method, credentials: 'same-origin', cache: 'no-store',
  headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async response => ({ status: response.status, data: await response.json().catch(() => ({})) }));

function CopyLine({ value, label }) {
  const [copied, setCopied] = useState(false);
  async function copy() { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* sin permiso */ } }
  return <div className="hft-line"><span className="hft-prompt" aria-hidden="true">&gt;</span><code title={value}>{value}</code>
    <button type="button" onClick={copy} aria-label={copied ? 'Copiado' : `Copiar ${label}`}>{copied ? <Check size={14} /> : <Copy size={14} />}</button></div>;
}

export default function FilesTerminal() {
  const [state, setState] = useState<Record<string, any>>({ status: 'loading' });
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [fresh, setFresh] = useState(null);
  const load = useCallback(async () => {
    try {
      const { status, data } = await call('GET');
      if (status === 401 || status === 403) return setState({ status: 'hidden' });
      // A reply without the package details is treated as unavailable: a malformed answer must not take the whole screen down.
      if (!data.ok || typeof data.package?.name !== 'string') throw new Error(data.error);
      setState({ status: 'ready', ...data });
    } catch { setState(current => current.status === 'ready' ? current : { status: 'error' }); }
  }, []);
  useEffect(() => {
    void load();
    window.addEventListener('hashcod:signed-in', load);
    window.addEventListener('hashcod:file-vault-saved', load);
    return () => { window.removeEventListener('hashcod:signed-in', load); window.removeEventListener('hashcod:file-vault-saved', load); };
  }, [load]);

  async function create() {
    setBusy(true); setError('');
    const { data } = await call('POST', { action: 'token.create', label: navigator.platform ? `Mi computadora (${navigator.platform})` : 'Mi computadora' }).catch(() => ({ data: {} }));
    setBusy(false);
    if (!data.ok) return setError(data.error || 'No se pudo crear el token. Intenta de nuevo.');
    setFresh({ token: data.token, login: data.login }); setState(current => ({ ...current, tokens: data.tokens }));
  }
  async function revoke(id) {
    setBusy(true); setError('');
    const { data } = await call('POST', { action: 'token.revoke', id }).catch(() => ({ data: {} }));
    setBusy(false);
    if (!data.ok) return setError(data.error || 'No se pudo revocar el token.');
    setState(current => ({ ...current, tokens: data.tokens }));
  }

  if (state.status === 'hidden' || state.status === 'loading') return null;
  if (state.status === 'error') return <p className="hft-error-line" role="status"><Terminal size={14} aria-hidden="true" />El terminal de Files no está disponible ahora.</p>;
  const { package: pkg, tokens = [], linked = 0, maxTokens = 5 } = state;
  return <section className="hft" aria-labelledby="hft-title" data-open={open ? '' : undefined}>
    <button type="button" className="hft-row" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-controls="hft-card">
      <span className="hft-seg hft-seg--icon" aria-hidden="true"><svg viewBox="0 0 256 256"><path fill="#CB3837" d={NPM_PATH} /></svg></span>
      <span className="hft-seg hft-seg--name" id="hft-title">{pkg.name}</span>
      <span className="hft-seg">v{pkg.version}</span>
      <span className="hft-seg hft-seg--muted"><Link2 size={12} aria-hidden="true" />{linked} {linked === 1 ? 'archivo' : 'archivos'}</span>
    </button>
    {open && <div className="hft-card" id="hft-card">
      <p className="hft-lead"><Terminal size={15} aria-hidden="true" /><span>Abre tus archivos desde el <b>cmd</b> o el terminal de tu computadora. Solo ves los de <b>tu cuenta</b>; para descargar se pide el código de cada archivo.</span></p>
      <ol className="hft-steps">
        <li><span>1</span><div><b>Crea tu token</b> (se muestra una sola vez).
          {fresh ? <div className="hft-fresh" role="status">
              <p><KeyRound size={13} aria-hidden="true" />Cópialo ahora y pégalo en tu terminal:</p>
              <CopyLine value={fresh.login} label="el comando de inicio de sesión" />
              <button type="button" className="hft-link" onClick={() => setFresh(null)}><X size={12} aria-hidden="true" />Ya lo guardé</button>
            </div>
            : <button type="button" className="hft-button" onClick={create} disabled={busy || tokens.length >= maxTokens}><KeyRound size={14} aria-hidden="true" />{busy ? 'Creando…' : 'Crear token'}</button>}
        </div></li>
        <li><span>2</span><div><b>Lista tus archivos</b><CopyLine value={`${pkg.run} ls`} label="el comando para listar" /></div></li>
        <li><span>3</span><div><b>Descarga uno</b><CopyLine value={`${pkg.run} get "nombre del archivo"`} label="el comando para descargar" /></div></li>
      </ol>
      <p className="hft-note"><ShieldCheck size={13} aria-hidden="true" /><span>Los archivos que subes ya quedan vinculados a tu cuenta. Uno anterior se vincula con <code>link "nombre"</code> y su código. Requiere Node 18 o superior.</span></p>
      {tokens.length > 0 && <ul className="hft-tokens" aria-label="Tus tokens">
        {tokens.map(token => <li key={token.id}><KeyRound size={13} aria-hidden="true" /><span>{token.label}<small>hcf_…{token.last4} · {new Date(token.created * 1000).toLocaleDateString('es')}</small></span>
          <button type="button" onClick={() => revoke(token.id)} disabled={busy} aria-label={`Revocar el token ${token.label}`}><Trash2 size={13} /></button></li>)}
      </ul>}
      {error && <p className="hft-error" role="alert">{error}</p>}
    </div>}
  </section>;
}
