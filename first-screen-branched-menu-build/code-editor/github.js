// GitHub desde el editor de código (docs/CODE_EDITOR.md): el navegador habla directo con api.github.com con el token personal de la
// persona; el token nunca pasa por el servidor de Hashcod. Crea el repositorio y sube todos los archivos abiertos en un solo commit
// (API de datos de Git: blobs → árbol → commit → rama), sube cambios después y publica Gists.
const API = 'https://api.github.com';
const TOKEN_KEY = 'hashcodGithubToken', REPO_KEY = 'hashcodCodeEditorRepo';

// Crear el token con los permisos justos ya marcados (repo para crear y subir, gist para los Gists).
export const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,gist&description=Hashcod%20Codespace%20%C2%B7%20Editor';

export function readToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
export function saveToken(token, remember) {
  try {
    sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY);
    if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch { /* sin almacenamiento: dura lo que dure la página */ }
}
export function readRepo() {
  try { const r = JSON.parse(localStorage.getItem(REPO_KEY) || 'null'); return r && r.full_name ? r : null; } catch { return null; }
}
export function saveRepo(repo) {
  try { repo ? localStorage.setItem(REPO_KEY, JSON.stringify(repo)) : localStorage.removeItem(REPO_KEY); } catch { /* ignorar */ }
}

function explain(status, data, what) {
  const msg = String(data?.message || '');
  if (status === 0) return 'No se pudo conectar con GitHub. Revisa tu conexión.';
  if (status === 401) return 'GitHub no aceptó el token: puede estar mal copiado, vencido o revocado. Crea uno nuevo.';
  if (status === 403 && /rate limit/i.test(msg)) return 'GitHub limitó las peticiones por un rato. Intenta de nuevo en unos minutos.';
  if (status === 403 || status === 404 && what !== 'ref') return 'El token no tiene permiso para esto. Créalo con los permisos «repo» y «gist».';
  if (status === 422 && /name already exists/i.test(JSON.stringify(data?.errors || msg))) return 'Ya tienes un repositorio con ese nombre en GitHub: elige otro.';
  if (status === 422) return 'GitHub no aceptó los datos: ' + (data?.errors?.[0]?.message || msg || 'revisa el nombre.');
  return `GitHub respondió ${status}${msg ? ': ' + msg : ''}.`;
}

async function gh(token, method, path, body, what = '') {
  let res, data = null;
  try {
    res = await fetch(API + path, {
      method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    data = res.status === 204 ? {} : await res.json().catch(() => null);
  } catch { throw Object.assign(new Error(explain(0)), { status: 0 }); }
  if (!res.ok) throw Object.assign(new Error(explain(res.status, data, what)), { status: res.status, data });
  return data;
}

/** Comprueba el token: devuelve la cuenta {login, name, avatar_url, html_url} y si puede crear repos privados y Gists. */
export async function verifyToken(token) {
  const user = await gh(token, 'GET', '/user');
  return { login: user.login, name: user.name || user.login, avatar_url: user.avatar_url, html_url: user.html_url };
}

/** Un nombre de repositorio válido para GitHub (letras, números, «.», «-», «_»). */
export function repoSlug(text) {
  const s = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 90);
  return s || 'hashcod-proyecto';
}

const b64 = text => { const bytes = new TextEncoder().encode(text); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const cleanPath = name => String(name).replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..').join('/');
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Sube los archivos como un commit sobre la rama (por defecto la principal del repositorio). onStep(texto) informa el avance. */
export async function pushFiles(token, repo, files, message, onStep) {
  const fn = repo.full_name, branch = repo.branch || 'main';
  onStep?.('Leyendo la rama…');
  let ref = null;
  // Recién creado, GitHub tarda un momento en tener la rama inicial.
  for (let i = 0; i < 6 && !ref; i++) {
    try { ref = await gh(token, 'GET', `/repos/${fn}/git/ref/heads/${encodeURIComponent(branch)}`, null, 'ref'); }
    catch (e) { if (e.status !== 404 && e.status !== 409) throw e; await wait(800 * (i + 1)); }
  }
  if (!ref) throw new Error(`No se encontró la rama «${branch}» en ${fn}.`);
  const base = await gh(token, 'GET', `/repos/${fn}/git/commits/${ref.object.sha}`);
  const entries = [];
  for (const [i, f] of files.entries()) {
    onStep?.(`Subiendo ${i + 1} de ${files.length}: ${cleanPath(f.name)}`);
    const blob = await gh(token, 'POST', `/repos/${fn}/git/blobs`, f.doc ? { content: b64(f.doc), encoding: 'base64' } : { content: '', encoding: 'utf-8' });
    entries.push({ path: cleanPath(f.name), mode: '100644', type: 'blob', sha: blob.sha });
  }
  onStep?.('Creando el commit…');
  const tree = await gh(token, 'POST', `/repos/${fn}/git/trees`, { base_tree: base.tree.sha, tree: entries });
  const commit = await gh(token, 'POST', `/repos/${fn}/git/commits`, { message, tree: tree.sha, parents: [base.sha] });
  await gh(token, 'PATCH', `/repos/${fn}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha });
  return { sha: commit.sha, html_url: `https://github.com/${fn}/commit/${commit.sha}` };
}

/** Crea el repositorio (con su rama inicial) y sube los archivos en el primer commit. */
export async function createRepoWithFiles(token, { name, description, isPrivate }, files, onStep) {
  onStep?.('Creando el repositorio…');
  const repo = await gh(token, 'POST', '/user/repos', { name: repoSlug(name), description: description || 'Creado desde el editor de Hashcod Codespace', private: Boolean(isPrivate), auto_init: true });
  const linked = { full_name: repo.full_name, html_url: repo.html_url, branch: repo.default_branch || 'main', private: repo.private };
  const commit = await pushFiles(token, linked, files, 'Primer commit desde Hashcod Codespace', onStep);
  return { repo: linked, commit };
}

/** Publica un archivo como Gist (secreto salvo que se pida público). */
export async function createGist(token, file, isPublic = false) {
  const gist = await gh(token, 'POST', '/gists', { description: `${file.name} · desde Hashcod Codespace`, public: Boolean(isPublic), files: { [file.name.split('/').pop()]: { content: file.doc } } });
  return { html_url: gist.html_url, id: gist.id };
}
