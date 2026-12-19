// Hashcod Send — the sending side of the protocol in hashcod-send-lib.php.
//
// Files travel as fixed-size chunks (8 MiB, told by the server on create) following the tus
// resumable-upload model (https://tus.io/protocols/resumable-upload): every chunk names its byte offset,
// the server answers how many bytes it now holds (`received`), and after a dropped connection or a
// server hiccup the client resumes from exactly that offset instead of starting the file over. A 409
// carries the server's resume point. Transient failures retry with exponential backoff, and a browser
// that went offline waits for the `online` event before trying again.

export const API = '/api/hashcod-send';
export const MAX_FILES = 200;
export const MAX_FILE = 2 * 1073741824;
export const MAX_TOTAL = 5 * 1073741824;
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];

export class UploadAborted extends Error {
  constructor() { super('Envío cancelado.'); this.aborted = true; }
}

async function postJson(body, signal) {
  const response = await fetch(API, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo conectar con la plataforma.'), { status: response.status });
  return data;
}

// XHR (not fetch) so each chunk reports real upload progress.
function sendChunk({ code, ownerToken, index, offset, blob, onProgress, controller }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('action', 'chunk');
    form.append('code', code);
    form.append('ownerToken', ownerToken);
    form.append('index', String(index));
    form.append('offset', String(offset));
    form.append('chunk', blob, 'chunk');
    xhr.open('POST', API);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded); };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve(data);
      else reject(Object.assign(new Error(data.error || 'El servidor rechazó el trozo.'), { status: xhr.status, received: data.received }));
    };
    xhr.onerror = () => reject(Object.assign(new Error('Se cortó la conexión.'), { status: 0 }));
    xhr.onabort = () => reject(new UploadAborted());
    controller.xhr = xhr;
    xhr.send(form);
  });
}

function wait(ms, controller) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() { window.removeEventListener('online', done); controller.wake = null; resolve(); }
    if (!navigator.onLine) window.addEventListener('online', done, { once: true });
    controller.wake = () => { clearTimeout(timer); window.removeEventListener('online', done); reject(new UploadAborted()); };
  });
}

/**
 * Uploads `items` ([{ file, path }]) as one package. `onProgress({ sent, total, index, retrying })`
 * reports bytes the server has confirmed plus the in-flight chunk. Returns { code, ownerToken,
 * expiresAt, package }. `controller.abort()` cancels (and the caller deletes the half-sent package).
 */
export async function uploadPackage({ items, note, device, onProgress, controller }) {
  const total = items.reduce((sum, item) => sum + item.file.size, 0);
  controller.abort = () => { controller.aborted = true; controller.xhr?.abort(); controller.wake?.(); };
  const created = await postJson({
    action: 'create', note, device,
    files: items.map(({ file, path }) => ({ name: file.name, size: file.size, type: file.type, path: path || '' })),
  });
  controller.created = created;
  const chunkSize = created.chunkSize || 8 * 1048576;
  let confirmed = 0;
  for (let index = 0; index < items.length; index += 1) {
    const { file } = items[index];
    let offset = 0;
    let attempt = 0;
    while (offset < file.size) {
      if (controller.aborted) throw new UploadAborted();
      const blob = file.slice(offset, Math.min(file.size, offset + chunkSize));
      try {
        onProgress({ sent: confirmed + offset, total, index, retrying: attempt > 0 });
        const result = await sendChunk({
          code: created.code, ownerToken: created.ownerToken, index, offset, blob, controller,
          onProgress: loaded => onProgress({ sent: confirmed + offset + Math.min(loaded, blob.size), total, index, retrying: false }),
        });
        offset = result.received;
        attempt = 0;
      } catch (error) {
        if (error.aborted || controller.aborted) throw new UploadAborted();
        if (error.status === 409 && Number.isFinite(error.received)) { offset = error.received; continue; } // resume where the server is
        const transient = error.status === 0 || error.status === 429 || error.status >= 500 || /reintentará/.test(error.message);
        if (!transient || attempt >= RETRY_DELAYS.length) throw error;
        onProgress({ sent: confirmed + offset, total, index, retrying: true });
        await wait(RETRY_DELAYS[attempt], controller);
        attempt += 1;
      }
    }
    confirmed += file.size;
    onProgress({ sent: confirmed, total, index, retrying: false });
  }
  const finished = await postJson({ action: 'finish', code: created.code, ownerToken: created.ownerToken });
  // savedToNotes: el gateway de Rust dejó el código en Notas › Códigos (solo con sesión de cuenta; rust-gateway/src/notes.rs).
  // notesReason: «signin» sin sesión de cuenta; «unavailable» si Notas no respondió (o el gateway no está y contestó PHP solo).
  const savedToNotes = finished.savedToNotes === true;
  const notesReason = savedToNotes ? '' : finished.notesReason === 'signin' ? 'signin' : 'unavailable';
  return { code: created.code, ownerToken: created.ownerToken, expiresAt: created.expiresAt, package: finished.package, savedToNotes, notesReason };
}

export function deletePackage(code, ownerToken) {
  return postJson({ action: 'delete', code, ownerToken });
}

/** Files from a drop, including whole folders (each file keeps its folder path inside the package). */
export async function filesFromDrop(dataTransfer) {
  const entries = Array.from(dataTransfer.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return Array.from(dataTransfer.files || []).map(file => ({ file, path: '' }));
  const out = [];
  async function walk(entry, dir) {
    if (out.length > MAX_FILES) return;
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject)).catch(() => null);
      if (file) out.push({ file, path: dir });
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    const here = dir ? `${dir}/${entry.name}` : entry.name;
    for (;;) {
      const batch = await new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      for (const child of batch) await walk(child, here);
    }
  }
  for (const entry of entries) await walk(entry, '');
  return out;
}

/** Files from <input type=file webkitdirectory>: the folder path comes from webkitRelativePath. */
export function filesFromInput(fileList) {
  return Array.from(fileList || []).map(file => {
    const rel = file.webkitRelativePath || '';
    return { file, path: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '' };
  });
}
