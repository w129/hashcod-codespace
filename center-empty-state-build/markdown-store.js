import { PGliteWorker } from '@electric-sql/pglite/worker';
import { drizzle } from 'drizzle-orm/pglite';
import { bigint, integer, pgTable, text, uuid, vector } from 'drizzle-orm/pg-core';
import { desc, eq, sql } from 'drizzle-orm';
import { search } from '@paradedb/drizzle-paradedb';
import { markdownVector, MAX_MARKDOWN_BYTES, MAX_TITLE_LENGTH, utf8Bytes, VECTOR_DIMENSIONS } from './markdown-vectors.js';

export { MAX_MARKDOWN_BYTES, MAX_TITLE_LENGTH } from './markdown-vectors.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const documents = pgTable('markdown_documents', {
  id: uuid('id').primaryKey(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  updated: bigint('updated_at', { mode: 'number' }).notNull(),
  byteSize: integer('byte_size').notNull(),
  embedding: vector('embedding', { dimensions: VECTOR_DIMENSIONS }).notNull(),
});
const summary = { id: documents.id, title: documents.title, updated: documents.updated, byteSize: documents.byteSize };

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function storageFailure(error) {
  if (['INVALID', 'CONFLICT', 'NOT_FOUND', 'CLOSED'].includes(error?.code)) return error;
  // PGlite may wrap the IndexedDB DOMException in a driver error.
  const detail = [error?.name, error?.message, error?.cause?.name, error?.cause?.message].join(' ');
  if (/quota|disk.full|no space|storage.*full/i.test(detail)) return failure('QUOTA', 'No queda espacio disponible en este navegador. Exporta tus documentos antes de liberar espacio.');
  return failure('STORAGE', 'No se pudo completar la operación local. Conserva tu texto e inténtalo de nuevo.');
}

function rowValue(row) {
  if (!row) return null;
  const { updated, ...rest } = row;
  return { ...rest, updatedAt: new Date(updated).toISOString() };
}

function validId(id) {
  if (!UUID.test(id || '')) throw failure('INVALID', 'El documento no es válido.');
}

function documentValues(title, content) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TITLE_LENGTH || title.includes('\0')) throw failure('INVALID', `Escribe un título de hasta ${MAX_TITLE_LENGTH} caracteres.`);
  if (typeof content !== 'string' || content.includes('\0') || utf8Bytes(content) > MAX_MARKDOWN_BYTES) throw failure('INVALID', 'Cada documento admite hasta 1 MiB de texto Markdown.');
  const cleanTitle = title.trim();
  return { title: cleanTitle, content, byteSize: utf8Bytes(cleanTitle) + utf8Bytes(content) };
}

function documentEmbedding(title, content) {
  return markdownVector(`${title} ${title} ${content}`) || [1, ...Array(VECTOR_DIMENSIONS - 1).fill(0)];
}

export async function createMarkdownStore(client) {
  await client.exec(`CREATE EXTENSION IF NOT EXISTS vector;
    CREATE TABLE IF NOT EXISTS markdown_documents (
      id uuid PRIMARY KEY, title text NOT NULL, content text NOT NULL,
      updated_at bigint NOT NULL, byte_size integer NOT NULL,
      embedding vector(${VECTOR_DIMENSIONS}) NOT NULL
    );`);
  const db = drizzle({ client, jit: false });
  let closed = false;
  const run = async callback => {
    if (closed) throw failure('CLOSED', 'La biblioteca está cerrada. Vuelve a abrirla.');
    try { return await callback(); } catch (error) { throw storageFailure(error); }
  };

  return {
    list(query = '') {
      return run(async () => {
        if (typeof query !== 'string' || query.length > 500) throw failure('INVALID', 'La búsqueda admite hasta 500 caracteres.');
        const needle = query.trim();
        if (!needle) return (await db.select(summary).from(documents).orderBy(desc(documents.updated), documents.id)).map(rowValue);
        const embedding = markdownVector(needle);
        if (!embedding) return [];
        const distance = search.cosineDistance(documents.embedding, embedding);
        return (await db.select({ ...summary, score: sql`greatest(0, 1 - (${distance}))`.mapWith(Number) })
          .from(documents).where(sql`${distance} < 0.92`).orderBy(distance, desc(documents.updated)).limit(100)).map(rowValue);
      });
    },
    get(id) {
      return run(async () => {
        validId(id);
        const [row] = await db.select({ ...summary, content: documents.content }).from(documents).where(eq(documents.id, id));
        return rowValue(row);
      });
    },
    save({ id, title, content, expectedUpdatedAt } = {}) {
      return run(async () => {
        const { title: cleanTitle, byteSize } = documentValues(title, content);
        const embedding = documentEmbedding(cleanTitle, content);
        let row;
        if (id) {
          validId(id);
          const expected = typeof expectedUpdatedAt === 'string' ? Date.parse(expectedUpdatedAt) : NaN;
          if (!Number.isSafeInteger(expected)) throw failure('CONFLICT', 'Vuelve a abrir el documento antes de guardarlo.');
          const updated = Math.max(Date.now(), expected + 1);
          [row] = await db.update(documents).set({ title: cleanTitle, content, byteSize, embedding, updated })
            .where(sql`${documents.id} = ${id} AND ${documents.updated} = ${expected}`).returning({ ...summary, content: documents.content });
          if (!row) throw failure('CONFLICT', 'Este documento cambió en otra pestaña o fue eliminado. Conserva tu texto y vuelve a abrirlo.');
        } else {
          id = crypto.randomUUID();
          [row] = await db.insert(documents).values({ id, title: cleanTitle, content, byteSize, embedding, updated: Date.now() }).returning({ ...summary, content: documents.content });
        }
        // A successful save means the IndexedDB filesystem flush also completed.
        await client.syncToFs();
        return rowValue(row);
      });
    },
    importDocuments(items) {
      return run(async () => {
        if (!Array.isArray(items) || items.length < 1 || items.length > 200) throw failure('INVALID', 'Importa entre 1 y 200 documentos por lote.');
        const values = items.map(item => documentValues(item?.title, item?.content));
        if (values.reduce((total, item) => total + item.byteSize, 0) > 16 * MAX_MARKDOWN_BYTES) throw failure('INVALID', 'El lote admite hasta 16 MiB de texto Markdown y títulos.');
        const updated = Date.now();
        const inserts = values.map(item => ({ ...item, id: crypto.randomUUID(), updated, embedding: documentEmbedding(item.title, item.content) }));
        // New IDs preserve existing documents; one transaction prevents partially imported batches.
        await db.transaction(async transaction => { await transaction.insert(documents).values(inserts); });
        await client.syncToFs();
        return { count: inserts.length, ids: inserts.map(item => item.id) };
      });
    },
    remove(id) {
      return run(async () => {
        validId(id);
        await db.delete(documents).where(eq(documents.id, id));
        await client.syncToFs();
      });
    },
    stats() {
      return run(async () => {
        const [row] = await db.select({ count: sql`count(*)`.mapWith(Number), documentBytes: sql`coalesce(sum(${documents.byteSize}), 0)`.mapWith(Number) }).from(documents);
        return row;
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      await client.close();
    },
  };
}

export async function openMarkdownStore(ownerId, { signal } = {}) {
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  if (!UUID.test(ownerId || '')) throw failure('INVALID', 'Inicia sesión para abrir tu biblioteca local.');
  if (!globalThis.indexedDB || !globalThis.Worker || !globalThis.navigator?.locks || !globalThis.BroadcastChannel) throw failure('STORAGE', 'Este navegador no admite la biblioteca local. Usa una versión actual de Chrome, Edge, Firefox o Safari.');
  const name = `hashcod-markdown-v1-${ownerId.toLowerCase()}`;
  const worker = new Worker('/components/markdown/markdown-worker.js?v=2', { type: 'module', name: 'hashcod-markdown' });
  const client = new PGliteWorker(worker, { dataDir: `idb://${name}`, id: name });
  let timer;
  let onError;
  let onAbort;
  try {
    const failed = new Promise((_, reject) => {
      onError = () => reject(failure('STORAGE', 'No se pudo cargar la biblioteca local. Comprueba la conexión y vuelve a abrirla.'));
      worker.addEventListener('error', onError);
      timer = setTimeout(onError, 60000);
    });
    const cancelled = new Promise((_, reject) => {
      onAbort = () => reject(new DOMException('Consulta cancelada.', 'AbortError'));
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
    const initialized = (async () => { await client.waitReady; return createMarkdownStore(client); })();
    return await Promise.race([initialized, failed, cancelled]);
  } catch (error) {
    worker.terminate();
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    throw storageFailure(error);
  } finally {
    clearTimeout(timer);
    worker.removeEventListener('error', onError);
    signal?.removeEventListener('abort', onAbort);
  }
}
