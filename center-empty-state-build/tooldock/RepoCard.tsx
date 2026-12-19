import React, { useState } from 'react';
import { Star, GitFork, Eye, CircleDot, Scale, ExternalLink, Copy, Check, Trash2, Archive, History, LoaderCircle, TriangleAlert } from 'lucide-react';
import { avatarUrl } from './api';

// Tarjeta de un repositorio de la tooldock. Derivada del componente RepoCard del registro shadcn (variante «outline»: dueño/repo,
// descripción, temas, lenguaje con su color, estrellas, forks; MIT) y de las tarjetas de Watermelon UI / Beautiful UI, en el lenguaje
// .htk de la plataforma. Los datos vienen del servidor (toolbook-dock-lib.php), nunca de GitHub desde el navegador.

// Colores de lenguaje de github/linguist (MIT): solo los frecuentes; el resto usa gris.
const LANG_COLORS = { TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572A5', PHP: '#4F5D95', Go: '#00ADD8', Rust: '#dea584', Java: '#b07219',
  Kotlin: '#A97BFF', Swift: '#F05138', C: '#555555', 'C++': '#f34b7d', 'C#': '#178600', Ruby: '#701516', HTML: '#e34c26', CSS: '#663399', Shell: '#89e051',
  Vue: '#41b883', Svelte: '#ff3e00', Dart: '#00B4AB', 'Jupyter Notebook': '#DA5B0B', MDX: '#fcb32c', Lua: '#000080', Zig: '#ec915c', Elixir: '#6e4a7e' };
export const langColor = name => LANG_COLORS[name] || '#8b8b8b';

const compact = n => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.0', '')} M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace('.0', '')} k` : String(n);
const plural = (n, one, many) => `${n.toLocaleString('es')} ${n === 1 ? one : many}`;
const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat('es', { numeric: 'auto' }) : null;
export function ago(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const s = (t - Date.now()) / 1000;
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [2592000, 'day'], [31536000, 'month'], [Infinity, 'year']];
  const div = { second: 1, minute: 60, hour: 3600, day: 86400, month: 2592000, year: 31536000 };
  const [, unit] = steps.find(([lim]) => Math.abs(s) < lim);
  return rtf ? rtf.format(Math.round(s / div[unit]), unit) : new Date(t).toLocaleDateString('es');
}

/** La foto del dueño (servida por la plataforma); si no carga, sus iniciales. Las organizaciones, cuadradas como en GitHub. */
export function RepoAvatar({ repo, size = 28 }) {
  const [failed, setFailed] = useState(false);
  const org = repo.ownerType === 'Organization';
  const style = { width: size, height: size };
  if (failed || !repo.ownerId) {
    return <span className="tdk-avatar tdk-avatar--initials" data-org={org || undefined} style={{ ...style, fontSize: Math.round(size * 0.4) }} aria-hidden="true">{(repo.owner || '?').slice(0, 2).toUpperCase()}</span>;
  }
  return <img className="tdk-avatar" data-org={org || undefined} src={avatarUrl(repo.ownerId)} alt="" width={size} height={size} style={style} loading="lazy" decoding="async" draggable="false" onError={() => setFailed(true)} />;
}

export default function RepoCard({ item, refreshing, refreshNote, onRemove }) {
  const repo = item.repo;
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = `https://github.com/${repo.fullName}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(`git clone ${url}.git`); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* sin permiso: no pasa nada */ }
  };
  const stats = [
    { Icon: Star, value: repo.stars, label: plural(repo.stars, 'estrella', 'estrellas') },
    { Icon: GitFork, value: repo.forks, label: plural(repo.forks, 'fork', 'forks') },
    { Icon: Eye, value: repo.watchers, label: plural(repo.watchers, 'persona lo sigue', 'personas lo siguen') },
    { Icon: CircleDot, value: repo.issues, label: plural(repo.issues, 'issue abierto', 'issues abiertos') },
  ];
  return (
    <article className="tdk-repo" data-testid="repo-card" aria-busy={refreshing || undefined}>
      <header className="tdk-repo-head">
        <RepoAvatar repo={repo} size={40} />
        <div className="tdk-repo-title">
          <h3><span className="tdk-repo-owner">{repo.owner}</span><span className="tdk-repo-slash">/</span><span className="tdk-repo-name">{repo.name}</span></h3>
          <p className="tdk-repo-badges">
            <span className="tdk-badge">Público</span>
            {repo.archived ? <span className="tdk-badge tdk-badge--warn"><Archive aria-hidden size={11} strokeWidth={2} />Archivado</span> : null}
            {repo.fork ? <span className="tdk-badge"><GitFork aria-hidden size={11} strokeWidth={2} />Fork</span> : null}
            {refreshing ? <span className="tdk-badge tdk-badge--quiet"><LoaderCircle aria-hidden size={11} strokeWidth={2} className="tdk-spin" />Actualizando</span> : null}
          </p>
        </div>
      </header>
      {repo.gone ? <p className="tdk-repo-gone" role="status"><TriangleAlert aria-hidden size={14} strokeWidth={2} />Este repositorio ya no está en GitHub o pasó a privado. Estos son sus últimos datos.</p> : null}
      {refreshNote ? <p className="tdk-repo-note" role="status">{refreshNote}</p> : null}
      <p className={`tdk-repo-desc${repo.description ? '' : ' is-empty'}`}>{repo.description || 'Sin descripción.'}</p>
      {repo.topics?.length ? <ul className="tdk-repo-topics" aria-label="Temas">{repo.topics.map(t => <li key={t}>{t}</li>)}</ul> : null}
      <dl className="tdk-repo-stats">
        {repo.language ? <div title="Lenguaje principal"><dt className="tdk-sr">Lenguaje</dt><dd><i className="tdk-lang-dot" style={{ background: langColor(repo.language) }} aria-hidden="true" />{repo.language}</dd></div> : null}
        {stats.map(({ Icon, value, label }) => <div key={label} title={label}><dt className="tdk-sr">{label}</dt><dd><Icon aria-hidden size={14} strokeWidth={1.75} /><span aria-hidden="true">{compact(value)}</span></dd></div>)}
      </dl>
      <p className="tdk-repo-foot">
        {repo.license ? <span><Scale aria-hidden size={13} strokeWidth={1.75} />{repo.license}</span> : <span><Scale aria-hidden size={13} strokeWidth={1.75} />Sin licencia</span>}
        {repo.pushedAt ? <span><History aria-hidden size={13} strokeWidth={1.75} />Último cambio {ago(repo.pushedAt)}</span> : null}
        {repo.defaultBranch ? <span className="tdk-repo-branch">{repo.defaultBranch}</span> : null}
      </p>
      {repo.homepage ? <a className="tdk-repo-home" href={repo.homepage} target="_blank" rel="noopener noreferrer">{repo.homepage.replace(/^https:\/\//, '')}</a> : null}
      <footer className="tdk-actions">
        <a className="tdk-btn tdk-btn--primary" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden size={15} strokeWidth={1.75} />Abrir en GitHub</a>
        <button type="button" className="tdk-btn" onClick={copy}>{copied ? <Check aria-hidden size={15} strokeWidth={2} /> : <Copy aria-hidden size={15} strokeWidth={1.75} />}{copied ? 'Copiado' : 'Copiar clone'}</button>
        <button type="button" className={`tdk-btn tdk-btn--danger${confirm ? ' is-confirm' : ''}`} disabled={busy} aria-live="polite"
          onClick={async () => { if (!confirm) { setConfirm(true); return; } setBusy(true); try { await onRemove(); } finally { setBusy(false); setConfirm(false); } }}
          onBlur={() => setConfirm(false)}>
          <Trash2 aria-hidden size={15} strokeWidth={1.75} />{confirm ? '¿Quitar? Confirmar' : 'Quitar'}
        </button>
      </footer>
    </article>
  );
}
