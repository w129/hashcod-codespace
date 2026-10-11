// Local storage of the agent workspace: projects (with their virtual files) and sessions, in the user's own IndexedDB. Nothing is sent
// to the server except one model turn at a time. Falls back to memory when IndexedDB is unavailable (private mode).
const DB = 'hashcod-pi', VERSION = 1;
let opened;
const memory = { projects: new Map(), sessions: new Map() };

function open() {
  if (opened) return opened;
  opened = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no-idb')); return; }
    const request = indexedDB.open(DB, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('projectId', 'projectId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked'));
  }).catch(() => null);
  return opened;
}
const wrap = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

async function all(store) { const db = await open(); return db ? wrap(db.transaction(store).objectStore(store).getAll()) : [...memory[store].values()]; }
async function put(store, value) { const db = await open(); if (db) await wrap(db.transaction(store, 'readwrite').objectStore(store).put(value)); else memory[store].set(value.id, value); return value; }
async function remove(store, id) { const db = await open(); if (db) await wrap(db.transaction(store, 'readwrite').objectStore(store).delete(id)); else memory[store].delete(id); }

export const newProject = (name = 'Proyecto nuevo') => ({ id: uid(), name: String(name).slice(0, 60) || 'Proyecto nuevo', files: {}, createdAt: Date.now(), updatedAt: Date.now() });
export const newSession = (projectId, model = '') => ({ id: uid(), projectId, title: 'Sesión nueva', model, messages: [], plan: [], usage: { input: 0, output: 0 }, createdAt: Date.now(), updatedAt: Date.now() });

export async function listProjects() { return (await all('projects')).sort((a, b) => b.updatedAt - a.updatedAt); }
export const saveProject = project => put('projects', { ...project, updatedAt: Date.now() });
export async function deleteProject(id) { for (const s of await listSessions(id)) await remove('sessions', s.id); await remove('projects', id); }
export async function listSessions(projectId) { return (await all('sessions')).filter(s => s.projectId === projectId).sort((a, b) => b.updatedAt - a.updatedAt); }
export const saveSession = session => put('sessions', { ...session, updatedAt: Date.now() });
export const deleteSession = id => remove('sessions', id);
