// The two engines, each in a Web Worker so the page never waits on them:
//  - AnalysisClient: one long-lived worker with godev-analysis.wasm (go/types, vet analyzers, completion, refactoring, modules).
//  - runJob(): a fresh worker per run / test / debug session with godev-runner.wasm (Yaegi); stopping a job terminates its worker.
// The engines and the standard-library type bundle are served from <jupyter>/godev/ and fetched only when a tool first needs them.
import { PageConfig, URLExt } from '@jupyterlab/coreutils';

export class EngineError extends Error {
  constructor(message: string, readonly refused = false) { super(message); }
}

interface Manifest { version: string; files: Record<string, number>; }

let manifest: Promise<Manifest> | null = null;

export function assetBase(): string { return URLExt.join(PageConfig.getBaseUrl(), 'godev') + '/'; }

/** godev.json lists the engine files and the build version used to bust caches. */
export function loadManifest(): Promise<Manifest> {
  if (!manifest) {
    manifest = fetch(assetBase() + 'godev.json', { cache: 'no-cache' }).then(async r => {
      if (!r.ok) throw new EngineError('Los motores de Go Dev Studio no están instalados en este servidor (falta godev/godev.json).');
      return (await r.json()) as Manifest;
    });
    manifest.catch(() => { manifest = null; });
  }
  return manifest;
}

function workerFromSource(src: string): Worker {
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const w = new Worker(url);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return w;
}

const ANALYSIS_WORKER = `
let ready;
async function boot(base, v) {
  importScripts(base + 'wasm_exec.js?v=' + v);
  const go = new Go();
  const url = base + 'godev-analysis.wasm?v=' + v;
  let inst;
  try { inst = (await WebAssembly.instantiateStreaming(fetch(url), go.importObject)).instance; }
  catch (e) { inst = (await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), go.importObject)).instance; }
  go.run(inst);
  const r = await fetch(base + 'std.types.gz?v=' + v);
  if (!r.ok) throw new Error('no se pudo descargar la biblioteca estándar (' + r.status + ')');
  const err = self.godevAnalysis.load(new Uint8Array(await r.arrayBuffer()));
  if (err) throw new Error(err);
}
onmessage = async (e) => {
  const d = e.data;
  if (d.type === 'boot') { ready = boot(d.base, d.v); ready.then(() => postMessage({ type: 'booted' }), err => postMessage({ type: 'booted', error: String(err && err.message || err) })); return; }
  try {
    await ready;
    let out = self.godevAnalysis.call(d.method, d.params);
    if (typeof out !== 'string') out = await out;
    postMessage({ id: d.id, out });
  } catch (err) { postMessage({ id: d.id, error: String(err && err.message || err) }); }
};`;

export class AnalysisClient {
  private worker: Worker | null = null;
  private booting: Promise<void> | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  /** Starts the worker and loads the engine (once). */
  start(): Promise<void> {
    if (this.booting) return this.booting;
    this.booting = loadManifest().then(m => new Promise<void>((resolve, reject) => {
      const w = workerFromSource(ANALYSIS_WORKER);
      this.worker = w;
      w.onmessage = (e: MessageEvent) => {
        const d = e.data;
        if (d && d.type === 'booted') { d.error ? reject(new EngineError('El motor de análisis no arrancó: ' + d.error)) : resolve(); return; }
        if (!d || typeof d.id !== 'number') return;
        const p = this.pending.get(d.id);
        if (!p) return;
        this.pending.delete(d.id);
        if (d.error) { p.reject(new EngineError(d.error)); return; }
        let parsed: { result?: unknown; error?: string; refused?: boolean };
        try { parsed = JSON.parse(d.out); } catch { p.reject(new EngineError('respuesta del motor ilegible')); return; }
        if (parsed.error) p.reject(new EngineError(parsed.error, !!parsed.refused));
        else if (parsed.result && typeof parsed.result === 'object' && (parsed.result as { error?: string }).error) {
          const r = parsed.result as { error: string; refused?: boolean };
          p.reject(new EngineError(r.error, !!r.refused));
        } else p.resolve(parsed.result);
      };
      w.onerror = (e: ErrorEvent) => reject(new EngineError('El motor de análisis falló: ' + e.message));
      w.postMessage({ type: 'boot', base: assetBase(), v: m.version });
    }));
    this.booting.catch(() => { this.booting = null; this.worker?.terminate(); this.worker = null; });
    return this.booting;
  }

  get started(): boolean { return this.worker !== null; }

  async call<T>(method: string, params: unknown = {}): Promise<T> {
    await this.start();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, method, params: JSON.stringify(params) });
    });
  }
}

const RUNNER_WORKER = `
let decoders = {};
const out = (fd, text) => postMessage({ type: 'out', fd, text });
onmessage = async (e) => {
  const d = e.data;
  if (d.type === 'start') {
    try {
      importScripts(d.base + 'wasm_exec.js?v=' + d.v);
      const write = (fd, buf) => { const dec = decoders[fd] || (decoders[fd] = new TextDecoder()); out(fd, dec.decode(buf, { stream: true })); return buf.length; };
      self.fs.writeSync = write;
      self.fs.write = (fd, buf, offset, length, position, cb) => { if (offset !== 0 || length !== buf.length || position !== null) { cb(new Error('no soportado')); return; } cb(null, write(fd, buf)); };
      const go = new Go();
      go.exit = (code) => postMessage({ type: 'exit', code });
      const inst = await WebAssembly.instantiate(d.module, go.importObject);
      go.run(inst);
      await new Promise(r => setTimeout(r, 0));
      const R = self.godevRunner;
      let res;
      if (d.op === 'debug') res = R.debug(d.payload, ev => postMessage({ type: 'event', ev }));
      else { res = R[d.op](d.payload); if (typeof res !== 'string') res = await res; }
      postMessage({ type: 'done', out: res });
    } catch (err) { postMessage({ type: 'done', out: JSON.stringify({ error: String(err && err.message || err) }) }); }
  } else if (d.type === 'dbg') {
    let res;
    try { res = self.godevRunner.dbg(d.payload); } catch (err) { res = JSON.stringify({ error: String(err && err.message || err) }); }
    postMessage({ type: 'reply', id: d.id, out: res });
  }
};`;

let runnerModule: Promise<WebAssembly.Module> | null = null;

/** Compiles the runner once per page; every job instantiates it fresh in its own worker. */
function compiledRunner(): Promise<WebAssembly.Module> {
  if (!runnerModule) {
    runnerModule = loadManifest().then(async m => {
      const url = assetBase() + 'godev-runner.wasm?v=' + m.version;
      try { return await WebAssembly.compileStreaming(fetch(url)); }
      catch { const r = await fetch(url); if (!r.ok) throw new EngineError('no se pudo descargar el intérprete de Go (' + r.status + ')'); return WebAssembly.compile(await r.arrayBuffer()); }
    });
    runnerModule.catch(() => { runnerModule = null; });
  }
  return runnerModule;
}

export interface JobHandlers { output?: (fd: number, text: string) => void; event?: (ev: unknown) => void; }

/** One run / test / debug job. */
export class RunnerJob {
  private worker: Worker | null = null;
  private seq = 0;
  private replies = new Map<number, (out: string) => void>();
  private finished = false;
  readonly done: Promise<unknown>;
  private settle!: (v: unknown) => void;
  private fail!: (e: Error) => void;

  constructor(private handlers: JobHandlers) {
    this.done = new Promise((res, rej) => { this.settle = res; this.fail = rej; });
    this.done.catch(() => undefined);
  }

  async start(op: 'run' | 'test' | 'tests' | 'debug', payload: unknown): Promise<unknown> {
    const [module, m] = await Promise.all([compiledRunner(), loadManifest()]);
    const w = workerFromSource(RUNNER_WORKER);
    this.worker = w;
    let started: (v: unknown) => void;
    let failedStart: (e: Error) => void;
    const startResult = new Promise((res, rej) => { started = res; failedStart = rej; });
    w.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d) return;
      if (d.type === 'out') this.handlers.output?.(d.fd, d.text);
      else if (d.type === 'event') this.handlers.event?.(JSON.parse(d.ev));
      else if (d.type === 'reply') { this.replies.get(d.id)?.(d.out); this.replies.delete(d.id); }
      else if (d.type === 'done') {
        let parsed: { result?: unknown; error?: string };
        try { parsed = JSON.parse(d.out); } catch { parsed = { error: 'respuesta ilegible del intérprete' }; }
        if (parsed.error) { failedStart(new EngineError(parsed.error)); if (op !== 'debug') this.finish(new EngineError(parsed.error)); }
        else { started(parsed.result); if (op !== 'debug') this.finish(undefined, parsed.result); }
      } else if (d.type === 'exit' && op === 'debug') this.finish(undefined, { exit: d.code });
    };
    w.onerror = (e: ErrorEvent) => { const err = new EngineError('el intérprete se detuvo: ' + (e.message || 'error interno')); failedStart(err); this.finish(err); };
    w.postMessage({ type: 'start', base: assetBase(), v: m.version, module, op, payload: JSON.stringify(payload) });
    return startResult;
  }

  /** Sends a debugger command and returns its result. */
  dbg<T>(cmd: Record<string, unknown>): Promise<T> {
    if (!this.worker || this.finished) return Promise.reject(new EngineError('la sesión ya terminó'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.replies.set(id, out => {
        const p = JSON.parse(out) as { result?: T; error?: string };
        p.error ? reject(new EngineError(p.error)) : resolve(p.result as T);
      });
      this.worker!.postMessage({ type: 'dbg', id, payload: JSON.stringify(cmd) });
    });
  }

  /** Stops the job at once (terminates its worker). */
  stop(reason = 'detenido por el usuario'): void {
    if (this.finished) return;
    this.finish(new EngineError(reason));
  }

  get running(): boolean { return !this.finished; }

  private finish(err?: Error, value?: unknown): void {
    if (this.finished) return;
    this.finished = true;
    this.worker?.terminate();
    this.worker = null;
    err ? this.fail(err) : this.settle(value);
  }
}
