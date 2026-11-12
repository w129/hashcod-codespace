// Database adapters for Database Explorer. Each runs its engine in its own Web Worker, so a long query never freezes the page and
// «Cancelar» terminates it. Read-only is enforced by the database engine itself, not by inspecting the SQL:
//  - SQLite (sql.js, the real SQLite compiled to WebAssembly) on a .sqlite/.db file of the file browser — PRAGMA query_only = ON;
//  - PostgreSQL (PGlite, the real PostgreSQL compiled to WebAssembly) on a database kept in this browser —
//    SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY.
// No password is ever asked or stored: both engines are local. Remote PostgreSQL, MySQL and MongoDB need a TCP connection the browser
// cannot open; they are listed as unavailable.
import { assetBase, loadManifest } from '../../shared/apiClient';

export interface QueryResult { columns: string[]; rows: unknown[][]; affected: number; ms: number; }
export interface Column { name: string; type: string; nullable: boolean; pk: boolean; }
export interface Table { schema: string; name: string; kind: 'table' | 'view'; columns: Column[]; }

export interface Adapter {
  readonly kind: 'sqlite' | 'pglite';
  test(): Promise<string>;
  tables(): Promise<Table[]>;
  query(sql: string, writable: boolean): Promise<QueryResult[]>;
  cancel(): void;
  close(): void;
  /** SQLite only: the database bytes after writes, to save back to its file. */
  export?(): Promise<Uint8Array>;
}

const SQLITE_WORKER = `
let db, SQL;
onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.op === 'open') {
      importScripts(d.base + 'sql-wasm.js?v=' + d.v);
      SQL = await initSqlJs({ locateFile: f => d.base + f + '?v=' + d.v });
      db = d.bytes ? new SQL.Database(new Uint8Array(d.bytes)) : new SQL.Database();
      postMessage({ id: d.id, ok: true });
    } else if (d.op === 'exec') {
      db.exec('PRAGMA query_only = ' + (d.writable ? 'OFF' : 'ON'));
      const t0 = performance.now();
      const res = db.exec(d.sql);
      const affected = db.getRowsModified();
      postMessage({ id: d.id, ok: true, result: res.map(r => ({ columns: r.columns, rows: r.values })), affected, ms: performance.now() - t0 });
    } else if (d.op === 'export') {
      const bytes = db.export();
      postMessage({ id: d.id, ok: true, bytes }, [bytes.buffer]);
    }
  } catch (err) { postMessage({ id: d.id, ok: false, error: String(err && err.message || err) }); }
};`;

const PGLITE_WORKER = (base: string, v: string) => `
import { PGlite } from '${base}pglite/index.js?v=${v}';
let db;
onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.op === 'open') {
      db = await PGlite.create('idb://godev-' + d.name);
      postMessage({ id: d.id, ok: true });
    } else if (d.op === 'exec') {
      await db.exec(d.writable ? 'SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE' : 'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
      const t0 = performance.now();
      const res = await db.exec(d.sql, { rowMode: 'array' });
      const ms = performance.now() - t0;
      postMessage({ id: d.id, ok: true, result: res.map(r => ({ columns: (r.fields || []).map(f => f.name), rows: r.rows || [], affected: r.affectedRows || 0 })), ms });
    } else if (d.op === 'close') { await db?.close(); postMessage({ id: d.id, ok: true }); }
  } catch (err) { postMessage({ id: d.id, ok: false, error: String(err && err.message || err) }); }
};`;

abstract class WorkerAdapter {
  protected worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();

  protected abstract boot(): Promise<void>;

  protected spawn(src: string, module: boolean): void {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    this.worker = new Worker(url, module ? { type: 'module' } : undefined);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    this.worker.onmessage = (e: MessageEvent) => {
      const d = e.data as Record<string, unknown> & { id: number; ok: boolean; error?: string };
      const p = this.pending.get(d.id);
      if (!p) return;
      this.pending.delete(d.id);
      d.ok ? p.resolve(d) : p.reject(new Error(d.error || 'error de la base de datos'));
    };
    this.worker.onerror = (e: ErrorEvent) => { for (const p of this.pending.values()) p.reject(new Error(e.message || 'el motor de la base de datos falló')); this.pending.clear(); };
  }

  protected async send(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<Record<string, unknown>> {
    if (!this.worker) await this.boot();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ ...msg, id }, transfer);
    });
  }

  cancel(): void {
    for (const p of this.pending.values()) p.reject(new Error('consulta cancelada'));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null; // reopened on the next query
  }

  close(): void { this.worker?.terminate(); this.worker = null; }
}

export class SqliteAdapter extends WorkerAdapter implements Adapter {
  readonly kind = 'sqlite' as const;
  constructor(private load: () => Promise<Uint8Array | null>) { super(); }

  protected async boot(): Promise<void> {
    const m = await loadManifest();
    this.spawn(SQLITE_WORKER, false);
    const bytes = await this.load();
    const buf = bytes ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) : null;
    await this.send({ op: 'open', base: assetBase(), v: m.version, bytes: buf }, buf ? [buf] : []); // the worker exists now: no re-boot
  }

  async test(): Promise<string> {
    const r = await this.query('SELECT sqlite_version()', false);
    return 'SQLite ' + String(r[0]?.rows[0]?.[0] ?? '?');
  }

  async tables(): Promise<Table[]> {
    const r = await this.query("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name", false);
    const out: Table[] = [];
    for (const [name, type] of (r[0]?.rows ?? []) as [string, string][]) {
      const cols = await this.query(`SELECT name, type, "notnull", pk FROM pragma_table_info('${name.replace(/'/g, "''")}')`, false);
      out.push({ schema: 'main', name, kind: type === 'view' ? 'view' : 'table', columns: ((cols[0]?.rows ?? []) as [string, string, number, number][]).map(([n, t, nn, pk]) => ({ name: n, type: t || '—', nullable: !nn, pk: pk > 0 })) });
    }
    return out;
  }

  async query(sql: string, writable: boolean): Promise<QueryResult[]> {
    const d = await this.send({ op: 'exec', sql, writable });
    const res = (d.result as { columns: string[]; rows: unknown[][] }[]) ?? [];
    const affected = Number(d.affected ?? 0), ms = Number(d.ms ?? 0);
    return res.length ? res.map(r => ({ ...r, affected, ms })) : [{ columns: [], rows: [], affected, ms }];
  }

  async export(): Promise<Uint8Array> {
    const d = await this.send({ op: 'export' });
    return d.bytes as Uint8Array;
  }
}

export class PgliteAdapter extends WorkerAdapter implements Adapter {
  readonly kind = 'pglite' as const;
  constructor(private name: string) { super(); }

  protected async boot(): Promise<void> {
    const m = await loadManifest();
    this.spawn(PGLITE_WORKER(assetBase(), m.version), true);
    await this.send({ op: 'open', name: this.name });
  }

  async test(): Promise<string> {
    const r = await this.query('SELECT version()', false);
    return String(r[0]?.rows[0]?.[0] ?? 'PostgreSQL').split(' on ')[0];
  }

  async tables(): Promise<Table[]> {
    const r = await this.query(`SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.data_type, c.is_nullable,
      EXISTS (SELECT 1 FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage k ON k.constraint_name = tc.constraint_name AND k.table_schema = tc.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema AND tc.table_name = c.table_name AND k.column_name = c.column_name)
      FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, c.ordinal_position`, false);
    const by = new Map<string, Table>();
    for (const [schema, name, type, col, dt, nullable, pk] of (r[0]?.rows ?? []) as [string, string, string, string, string, string, boolean][]) {
      const key = `${schema}.${name}`;
      if (!by.has(key)) by.set(key, { schema, name, kind: type === 'VIEW' ? 'view' : 'table', columns: [] });
      by.get(key)!.columns.push({ name: col, type: dt, nullable: nullable === 'YES', pk: !!pk });
    }
    return [...by.values()];
  }

  async query(sql: string, writable: boolean): Promise<QueryResult[]> {
    const d = await this.send({ op: 'exec', sql, writable });
    const res = (d.result as { columns: string[]; rows: unknown[][]; affected: number }[]) ?? [];
    const ms = Number(d.ms ?? 0);
    return res.length ? res.map(r => ({ ...r, ms })) : [{ columns: [], rows: [], affected: 0, ms }];
  }
}
