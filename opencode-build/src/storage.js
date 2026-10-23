// Persistent memory + skills, inspired by two of Cindy's (https://github.com/makecindy/cindy, Apache-2.0; no
// code copied — Cindy is a native Electron/mobile app with real OS access, unrelated to this browser-sandboxed
// agent) "yours to shape" ideas: Memory ("correct her once and she does it right from then on") and Skills
// ("teach a way of working once and reuse it everywhere"). Both are plain data kept in THIS browser's
// IndexedDB — nothing reaches the platform — and are folded into the system prompt on every turn.
const DB = 'hashcod-opencode', VERSION = 1;
const MEMORY_MAX = 8000, SKILL_BODY_MAX = 4000, SKILLS_MAX = 40;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('memory')) db.createObjectStore('memory');
      if (!db.objectStoreNames.contains('skills')) db.createObjectStore('skills', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const idb = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function getMemory() {
  const db = await open();
  try { return (await idb(db.transaction('memory').objectStore('memory').get('doc'))) || ''; }
  finally { db.close(); }
}

export async function setMemory(text) {
  const db = await open();
  try { await idb(db.transaction('memory', 'readwrite').objectStore('memory').put(String(text || '').slice(0, MEMORY_MAX), 'doc')); }
  finally { db.close(); }
}

/** Appends a dated note (used by the agent's own `remember` tool) instead of replacing the whole document. */
export async function appendMemory(note) {
  const current = await getMemory();
  const stamp = new Date().toISOString().slice(0, 10);
  const next = `${current ? current + '\n' : ''}- [${stamp}] ${String(note).slice(0, 400)}`.slice(-MEMORY_MAX);
  await setMemory(next);
  return next;
}

export async function listSkills() {
  const db = await open();
  try { return (await idb(db.transaction('skills').objectStore('skills').getAll())) || []; }
  finally { db.close(); }
}

export async function saveSkill({ id, name, description, body }) {
  if (!name || !String(name).trim()) throw new Error('El skill necesita un nombre.');
  const db = await open();
  try {
    const skill = { id: id || `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: String(name).slice(0, 60), description: String(description || '').slice(0, 160), body: String(body || '').slice(0, SKILL_BODY_MAX) };
    const existing = await idb(db.transaction('skills').objectStore('skills').getAll());
    if (!id && existing.length >= SKILLS_MAX) throw new Error(`Máximo ${SKILLS_MAX} skills guardados.`);
    await idb(db.transaction('skills', 'readwrite').objectStore('skills').put(skill));
    return skill;
  } finally { db.close(); }
}

export async function deleteSkill(id) {
  const db = await open();
  try { await idb(db.transaction('skills', 'readwrite').objectStore('skills').delete(id)); }
  finally { db.close(); }
}

export async function findSkill(name) {
  const skills = await listSkills();
  const needle = String(name || '').trim().toLowerCase();
  return skills.find(s => s.name.toLowerCase() === needle) || null;
}
