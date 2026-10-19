// Fichas locales de este navegador. No se envían imágenes ni textos al servidor.
const DB_NAME = 'hashcod-analysis-library';
const STORE_NAME = 'analyses';
let opened;

export const LIMITS = Object.freeze({
  title: 120,
  summary: 400,
  description: 20000,
  image: 2 * 1024 * 1024,
  cards: 200,
});

function field(value, name, limit, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new Error(`El campo ${name} debe ser texto.`);
  const text = value.trim();
  if (required && !text) throw new Error(`Completa ${name}.`);
  if (text.length > limit) throw new Error(`El campo ${name} admite hasta ${limit} caracteres.`);
  return text;
}

function imageData(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > Math.ceil(LIMITS.image / 3) * 4 + 32) {
    throw new Error('La imagen no puede superar 2 MB.');
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) {
    throw new Error('Selecciona una imagen PNG, JPEG o WebP válida.');
  }
  const payload = match[2];
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  if (payload.length / 4 * 3 - padding > LIMITS.image) {
    throw new Error('La imagen no puede superar 2 MB.');
  }
  return value;
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    return [...globalThis.crypto.getRandomValues(new Uint8Array(16))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Este navegador no permite generar un identificador seguro.');
}

export function normalizeAnalysis(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Los datos de la ficha no son válidos.');
  }
  const title = field(input.title, 'nombre del análisis', LIMITS.title, true);
  const summary = field(input.summary, 'de qué trata', LIMITS.summary, true);
  const description = field(input.description, 'descripción', LIMITS.description);
  const image = imageData(input.image);
  return { id: newId(), title, summary, description, image, createdAt: Date.now() };
}

function storageError(error) {
  if (error?.name === 'QuotaExceededError') {
    return new Error('No hay espacio suficiente en este navegador para guardar la ficha.');
  }
  return new Error('No se pudo acceder a la biblioteca local. Comprueba que el almacenamiento del navegador esté habilitado e inténtalo de nuevo.');
}

function openDatabase() {
  if (opened) return opened;
  opened = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Este navegador no permite guardar la biblioteca local.'));
      return;
    }
    let request;
    try { request = globalThis.indexedDB.open(DB_NAME, 1); }
    catch (error) { reject(storageError(error)); return; }
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); opened = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(storageError(request.error));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Cierra otras pestañas de la biblioteca y vuelve a intentarlo.'));
    };
  }).catch(error => { opened = undefined; throw error; });
  return opened;
}

export async function listAnalyses() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).getAll();
      let records;
      request.onsuccess = () => { records = request.result; };
      transaction.oncomplete = () => resolve(records.sort((a, b) => b.createdAt - a.createdAt));
      transaction.onabort = () => reject(storageError(transaction.error));
      transaction.onerror = () => {}; // onabort reports the transaction's final failure.
    } catch (error) { reject(storageError(error)); }
  });
}

export async function saveAnalysis(input) {
  const record = normalizeAnalysis(input);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let failure;
    try {
      // Count and insert share one serialized write transaction, including across tabs.
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      transaction.oncomplete = () => resolve(record);
      transaction.onabort = () => reject(failure || storageError(transaction.error));
      transaction.onerror = () => {};
      const count = store.count();
      count.onsuccess = () => {
        if (count.result >= LIMITS.cards) {
          failure = new Error(`La biblioteca local admite hasta ${LIMITS.cards} fichas.`);
          transaction.abort();
          return;
        }
        try { store.add(record); }
        catch (error) { failure = storageError(error); transaction.abort(); }
      };
    } catch (error) { reject(storageError(error)); }
  });
}
