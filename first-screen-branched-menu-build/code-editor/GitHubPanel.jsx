// Panel de GitHub del editor de código: conectar con un token personal (solo en este navegador), crear un repositorio y subir los
// archivos abiertos en el primer commit, subir cambios después y publicar el archivo actual como Gist (code-editor/github.js).
import React from 'react';
import { createPortal } from 'react-dom';
import { TOKEN_URL, readToken, saveToken, readRepo, saveRepo, verifyToken, repoSlug, createRepoWithFiles, pushFiles, createGist } from './github';

export function GitHubMark({ size = 16 }) {
  // Marca de GitHub (Octicon «mark-github», MIT, github.com/primer/octicons).
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
  </svg>;
}

const defaultRepoName = files => {
  const dir = files.map(f => f.name.split('/')[0]).find(d => d && !d.includes('.'));
  return repoSlug(dir ? `${dir}-hashcod` : 'hashcod-proyecto');
};

export default function GitHubPanel({ files, file, initialTab = 'repo', onClose, onToast }) {
  const [token, setToken] = React.useState(readToken);
  const [user, setUser] = React.useState(null);
  const [repo, setRepo] = React.useState(readRepo);
  const [tab, setTab] = React.useState(initialTab);
  const [busy, setBusy] = React.useState(false);
  const [step, setStep] = React.useState('');
  const [error, setError] = React.useState('');
  const [result, setResult] = React.useState(null);
  const [draft, setDraft] = React.useState({ token: '', remember: false, name: defaultRepoName(files), description: '', isPrivate: true, message: 'Actualizar desde Hashcod Codespace', gistPublic: false });
  const dialog = React.useRef(null);
  const set = patch => setDraft(d => ({ ...d, ...patch }));

  // Con un token guardado, comprobar de nuevo a quién pertenece (y si sigue valiendo).
  React.useEffect(() => {
    if (!token || user) return;
    let live = true;
    setBusy(true); setStep('Comprobando tu cuenta de GitHub…');
    verifyToken(token).then(u => { if (live) setUser(u); }).catch(e => { if (live) { setError(e.message); if (e.status === 401) { saveToken(''); setToken(''); } } })
      .finally(() => { if (live) { setBusy(false); setStep(''); } });
    return () => { live = false; };
  }, [token, user]);
  React.useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    dialog.current?.querySelector('input, button')?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  const run = async (label, fn) => {
    setBusy(true); setError(''); setResult(null); setStep(label);
    try { await fn(); } catch (e) { setError(e.message || 'Algo salió mal con GitHub.'); } finally { setBusy(false); setStep(''); }
  };
  const connect = () => run('Comprobando el token…', async () => {
    const t = draft.token.trim();
    if (!/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t)) throw new Error('Eso no parece un token de GitHub: empieza por «ghp_» o «github_pat_».');
    const u = await verifyToken(t);
    saveToken(t, draft.remember); setToken(t); setUser(u); set({ token: '' });
    onToast?.(`Conectado a GitHub como ${u.login}.`);
  });
  const disconnect = () => { saveToken(''); setToken(''); setUser(null); setResult(null); setError(''); onToast?.('GitHub desconectado: el token se borró de este navegador.'); };
  // Los vacíos no se suben, salvo los .gitkeep de las carpetas vacías (GitHub no guarda carpetas sin nada dentro).
  const nonEmpty = files.filter(f => f.doc.length > 0 || f.keep);
  const create = () => run('Creando el repositorio…', async () => {
    if (!nonEmpty.length) throw new Error('No hay nada que subir: todos los archivos están vacíos.');
    const { repo: r, commit } = await createRepoWithFiles(token, { name: draft.name, description: draft.description, isPrivate: draft.isPrivate }, nonEmpty, setStep);
    saveRepo(r); setRepo(r);
    setResult({ title: 'Repositorio creado', text: `${nonEmpty.length} ${nonEmpty.length === 1 ? 'archivo subido' : 'archivos subidos'} en el primer commit.`, url: r.html_url, link: r.full_name });
    onToast?.(`Repositorio ${r.full_name} creado en GitHub.`);
  });
  const push = () => run('Subiendo cambios…', async () => {
    if (!nonEmpty.length) throw new Error('No hay nada que subir: todos los archivos están vacíos.');
    const c = await pushFiles(token, repo, nonEmpty, draft.message.trim() || 'Actualizar desde Hashcod Codespace', setStep);
    setResult({ title: 'Cambios subidos', text: `Commit ${c.sha.slice(0, 7)} en ${repo.full_name}.`, url: c.html_url, link: 'Ver el commit' });
    onToast?.(`Cambios subidos a ${repo.full_name}.`);
  });
  const gist = () => run('Publicando el Gist…', async () => {
    if (!file.doc.trim()) throw new Error('El archivo está vacío: GitHub no acepta Gists vacíos.');
    const g = await createGist(token, file, draft.gistPublic);
    setResult({ title: draft.gistPublic ? 'Gist público publicado' : 'Gist secreto publicado', text: `«${file.name.split('/').pop()}» ya está en GitHub Gist.`, url: g.html_url, link: 'Abrir el Gist' });
    onToast?.('Gist publicado en GitHub.');
  });

  return createPortal(<div className="hce-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div ref={dialog} className="hce-modal hce-gh" role="dialog" aria-modal="true" aria-labelledby="hceGhTitle">
      <div className="hce-modal-head">
        <span className="hce-gh-mark"><GitHubMark size={20} /></span>
        <div><strong id="hceGhTitle">GitHub</strong><small>{user ? <>Conectado como <b>{user.login}</b></> : 'Conecta tu cuenta para crear repositorios y Gists'}</small></div>
        <button type="button" className="hce-icon" aria-label="Cerrar" onClick={onClose} disabled={busy}>×</button>
      </div>

      {!token && <div className="hce-modal-body">
        <ol className="hce-gh-steps">
          <li><span>1</span><div><b>Crea un token en GitHub</b><small>Con los permisos «repo» y «gist» ya marcados. Ponle la fecha de vencimiento que prefieras.</small>
            <a className="hce-btn hce-btn--ghost" href={TOKEN_URL} target="_blank" rel="noopener noreferrer"><GitHubMark size={13} />Crear token</a></div></li>
          <li><span>2</span><div><b>Pégalo aquí</b>
            <input className="hce-field" type="password" autoComplete="off" spellCheck={false} placeholder="ghp_… o github_pat_…" value={draft.token} onChange={e => set({ token: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter' && draft.token.trim()) connect(); }} aria-label="Token personal de GitHub" />
            <label className="hce-check"><input type="checkbox" checked={draft.remember} onChange={e => set({ remember: e.target.checked })} />Recordarlo en este navegador</label>
            <small>El token se usa solo desde tu navegador para hablar con GitHub: nunca pasa por el servidor de Hashcod. Sin «Recordar», se borra al cerrar la pestaña.</small></div></li>
        </ol>
        <button type="button" className="hce-btn hce-btn--primary hce-btn--block" onClick={connect} disabled={busy || !draft.token.trim()}><GitHubMark size={14} />{busy ? step : 'Conectar con GitHub'}</button>
      </div>}

      {token && <div className="hce-modal-body">
        {user && <div className="hce-gh-user">
          {user.avatar_url && <img src={`${user.avatar_url}${user.avatar_url.includes('?') ? '&' : '?'}s=64`} alt="" width="32" height="32" />}
          <div><b>{user.name}</b><a href={user.html_url} target="_blank" rel="noopener noreferrer">github.com/{user.login}</a></div>
          <button type="button" className="hce-link" onClick={disconnect} disabled={busy}>Desconectar</button>
        </div>}
        <div className="hce-seg" role="tablist" aria-label="Qué hacer en GitHub">
          <button type="button" role="tab" aria-selected={tab === 'repo'} onClick={() => { setTab('repo'); setResult(null); setError(''); }}>Repositorio</button>
          <button type="button" role="tab" aria-selected={tab === 'gist'} onClick={() => { setTab('gist'); setResult(null); setError(''); }}>Gist</button>
        </div>

        {tab === 'repo' && !repo && <div className="hce-form">
          <label className="hce-label">Nombre del repositorio
            <input className="hce-field" value={draft.name} onChange={e => set({ name: e.target.value })} onBlur={e => set({ name: repoSlug(e.target.value) })} spellCheck={false} /></label>
          <label className="hce-label">Descripción <span>(opcional)</span>
            <input className="hce-field" value={draft.description} onChange={e => set({ description: e.target.value })} placeholder="Creado desde el editor de Hashcod Codespace" /></label>
          <div className="hce-seg hce-seg--small">
            <button type="button" aria-pressed={draft.isPrivate} onClick={() => set({ isPrivate: true })}>Privado</button>
            <button type="button" aria-pressed={!draft.isPrivate} onClick={() => set({ isPrivate: false })}>Público</button>
          </div>
          <p className="hce-help">Se suben {nonEmpty.length} {nonEmpty.length === 1 ? 'archivo' : 'archivos'} con sus carpetas: {nonEmpty.slice(0, 4).map(f => f.name).join(', ')}{nonEmpty.length > 4 ? '…' : ''}</p>
          <button type="button" className="hce-btn hce-btn--primary hce-btn--block" onClick={create} disabled={busy || !user}><GitHubMark size={14} />{busy ? step : 'Crear repositorio y subir'}</button>
        </div>}

        {tab === 'repo' && repo && <div className="hce-form">
          <div className="hce-gh-repo">
            <GitHubMark size={14} /><a href={repo.html_url} target="_blank" rel="noopener noreferrer">{repo.full_name}</a>
            <span className="hce-pill">{repo.private ? 'Privado' : 'Público'} · {repo.branch}</span>
          </div>
          <label className="hce-label">Mensaje del commit
            <input className="hce-field" value={draft.message} onChange={e => set({ message: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') push(); }} /></label>
          <button type="button" className="hce-btn hce-btn--primary hce-btn--block" onClick={push} disabled={busy || !user}>{busy ? step : `Subir cambios (${nonEmpty.length} ${nonEmpty.length === 1 ? 'archivo' : 'archivos'})`}</button>
          <button type="button" className="hce-link" onClick={() => { saveRepo(null); setRepo(null); setResult(null); }} disabled={busy}>Usar otro repositorio</button>
        </div>}

        {tab === 'gist' && <div className="hce-form">
          <p className="hce-help">Publica «{file.name.split('/').pop()}» ({file.doc.split('\n').length} líneas) como Gist.</p>
          <div className="hce-seg hce-seg--small">
            <button type="button" aria-pressed={!draft.gistPublic} onClick={() => set({ gistPublic: false })}>Secreto</button>
            <button type="button" aria-pressed={draft.gistPublic} onClick={() => set({ gistPublic: true })}>Público</button>
          </div>
          <button type="button" className="hce-btn hce-btn--primary hce-btn--block" onClick={gist} disabled={busy || !user}>{busy ? step : 'Publicar Gist'}</button>
        </div>}
      </div>}

      {busy && <div className="hce-progress" role="status"><i />{step}</div>}
      {error && <p className="hce-error-box" role="alert">{error}</p>}
      {result && <div className="hce-success" role="status">
        <b>{result.title}</b><span>{result.text}</span>
        <a href={result.url} target="_blank" rel="noopener noreferrer">{result.link} ↗</a>
      </div>}
    </div>
  </div>, document.body);
}
