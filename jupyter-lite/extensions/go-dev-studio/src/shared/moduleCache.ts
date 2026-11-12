// Downloaded modules live in this browser's IndexedDB (database «godev», store «modules», key path@version), like the go
// command's module cache. Only versions whose zip hash matched the checksum database are stored (the engine checks before).
import type { Packages } from './types';

interface Entry { key: string; packages: Packages; hash: string; at: number; }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('godev', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('modules', { keyPath: 'key' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const r = fn(db.transaction('modules', mode).objectStore('modules'));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }).finally(() => db.close());
}

export async function putModule(path: string, version: string, packages: Packages, hash: string): Promise<void> {
  await tx('readwrite', s => s.put({ key: `${path}@${version}`, packages, hash, at: Date.now() } as Entry));
}

export async function getModule(path: string, version: string): Promise<Entry | undefined> {
  try { return await tx<Entry | undefined>('readonly', s => s.get(`${path}@${version}`) as IDBRequest<Entry | undefined>); } catch { return undefined; }
}

export async function cachedKeys(): Promise<string[]> {
  try { return (await tx<IDBValidKey[]>('readonly', s => s.getAllKeys())).map(String); } catch { return []; }
}

/** Packages of every required module of a go.mod that is in the cache. */
export async function modulePackages(goMod: string): Promise<Packages> {
  const out: Packages = {};
  const re = /^\s*(?:require\s+)?([a-zA-Z0-9][\w.\-~/]*\.[\w.\-~/]+)\s+(v[0-9][^\s]*)/gm;
  const body = goMod.replace(/\/\/[^\n]*/g, '');
  let m: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((m = re.exec(body))) {
    const key = `${m[1]}@${m[2]}`;
    if (seen.has(key) || m[1] === 'module') continue;
    seen.add(key);
    const e = await getModule(m[1], m[2]);
    if (e) Object.assign(out, e.packages);
  }
  return out;
}
