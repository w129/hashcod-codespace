// OpenFilm project storage: everything lives in THIS browser's IndexedDB — no server round-trip,
// same approach as opencode-build/src/storage.js's Memory + Skills. A project is a folder of text
// files (film.html + page*.html, per the real OpenFilm spec at github.com/openfilm/openfilm) plus
// binary assets (video/audio/images the user uploads). Nothing here is OpenFilm's own code — it's
// an independent re-implementation of its public file-format contract.
const DB = 'hashcod-openfilm', VERSION = 1;
const NAME_MAX = 80, FILE_MAX = 400000, PROJECTS_MAX = 60;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'key' }); // key = `${projectId}/${path}`
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'key' }); // key = `${projectId}/${path}`, value holds a Blob
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const idb = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

const DEFAULT_FILM = `<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe src="title.html#t=0,4"></iframe>
</section>
`;
const DEFAULT_PAGE = `<script type="module">
window.film = {
  frame(t) {
    document.body.style.cssText = 'margin:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;background:#0b0b0c;color:#fff;font:600 72px system-ui,sans-serif';
    document.body.textContent = 'Hashcod Codespace';
  },
  duration: 4,
};
</script>
`;

export async function listProjects() {
  const db = await open();
  try {
    const all = (await idb(db.transaction('projects').objectStore('projects').getAll())) || [];
    return all.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } finally { db.close(); }
}

export async function createProject(name) {
  const db = await open();
  try {
    const existing = (await idb(db.transaction('projects').objectStore('projects').getAll())) || [];
    if (existing.length >= PROJECTS_MAX) throw new Error(`Máximo ${PROJECTS_MAX} proyectos.`);
    const id = `film_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const project = { id, name: String(name || 'Sin título').slice(0, NAME_MAX), createdAt: now, updatedAt: now };
    const tx = db.transaction(['projects', 'files'], 'readwrite');
    tx.objectStore('projects').put(project);
    tx.objectStore('files').put({ key: `${id}/film.html`, projectId: id, path: 'film.html', content: DEFAULT_FILM });
    tx.objectStore('files').put({ key: `${id}/title.html`, projectId: id, path: 'title.html', content: DEFAULT_PAGE });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    return project;
  } finally { db.close(); }
}

export async function renameProject(id, name) {
  const db = await open();
  try {
    const store = db.transaction('projects', 'readwrite').objectStore('projects');
    const project = await idb(store.get(id));
    if (!project) return;
    project.name = String(name || project.name).slice(0, NAME_MAX);
    project.updatedAt = new Date().toISOString();
    await idb(store.put(project));
  } finally { db.close(); }
}

export async function touchProject(id) {
  const db = await open();
  try {
    const store = db.transaction('projects', 'readwrite').objectStore('projects');
    const project = await idb(store.get(id));
    if (!project) return;
    project.updatedAt = new Date().toISOString();
    await idb(store.put(project));
  } finally { db.close(); }
}

export async function deleteProject(id) {
  const db = await open();
  try {
    const tx = db.transaction(['projects', 'files', 'assets'], 'readwrite');
    tx.objectStore('projects').delete(id);
    for (const storeName of ['files', 'assets']) {
      const store = tx.objectStore(storeName);
      const keys = await idb(store.getAllKeys());
      keys.filter(k => k.startsWith(`${id}/`)).forEach(k => store.delete(k));
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  } finally { db.close(); }
}

export async function listFiles(projectId) {
  const db = await open();
  try {
    const files = (await idb(db.transaction('files').objectStore('files').getAll())) || [];
    const assets = (await idb(db.transaction('assets').objectStore('assets').getAll())) || [];
    return [
      ...files.filter(f => f.projectId === projectId).map(f => ({ path: f.path, kind: 'text', size: f.content.length })),
      ...assets.filter(a => a.projectId === projectId).map(a => ({ path: a.path, kind: 'asset', size: a.blob?.size || 0 })),
    ].sort((a, b) => a.path.localeCompare(b.path));
  } finally { db.close(); }
}

export async function readFile(projectId, path) {
  const db = await open();
  try { return (await idb(db.transaction('files').objectStore('files').get(`${projectId}/${path}`)))?.content ?? null; }
  finally { db.close(); }
}

export async function writeFile(projectId, path, content) {
  const db = await open();
  try {
    const text = String(content ?? '').slice(0, FILE_MAX);
    await idb(db.transaction('files', 'readwrite').objectStore('files').put({ key: `${projectId}/${path}`, projectId, path, content: text }));
    return text;
  } finally { db.close(); }
}

export async function deleteFile(projectId, path) {
  const db = await open();
  try { await idb(db.transaction('files', 'readwrite').objectStore('files').delete(`${projectId}/${path}`)); }
  finally { db.close(); }
}

export async function putAsset(projectId, path, blob) {
  const db = await open();
  try { await idb(db.transaction('assets', 'readwrite').objectStore('assets').put({ key: `${projectId}/${path}`, projectId, path, blob })); }
  finally { db.close(); }
}

export async function readAsset(projectId, path) {
  const db = await open();
  try { return (await idb(db.transaction('assets').objectStore('assets').get(`${projectId}/${path}`)))?.blob ?? null; }
  finally { db.close(); }
}

export async function deleteAsset(projectId, path) {
  const db = await open();
  try { await idb(db.transaction('assets', 'readwrite').objectStore('assets').delete(`${projectId}/${path}`)); }
  finally { db.close(); }
}
