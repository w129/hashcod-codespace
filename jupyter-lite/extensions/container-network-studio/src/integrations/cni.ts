// Loads the browser engine (go/dist → <jupyter>/cns/: the official CNI libraries compiled to WebAssembly) on first use and wraps
// its JSON calls. Nothing is loaded while JupyterLab starts: the Launcher opens without it.
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import type { Allocator } from '../core/simulationEngine';

export interface LibcniReport { valid: boolean; name: string; cniVersion: string; list: boolean; plugins: { index: number; type: string; ipamType?: string; ranges?: { subnet: string; rangeStart: string; rangeEnd: string; gateway: string }[][]; errors: string[] }[]; errors: string[]; supportedVersions: string[]; library: string; }
interface Raw { validate(t: string): string; allocate(q: string): string; capabilities(): string; }

let loading: Promise<Raw> | null = null;
export const engineBase = (): string => URLExt.join(PageConfig.getBaseUrl(), 'cns') + '/';

function script(src: string): Promise<void> {
  return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => fail(new Error('no se pudo cargar ' + src)); document.head.append(s); });
}

export function loadEngine(): Promise<Raw> {
  loading ??= (async () => {
    const base = engineBase();
    const m = await fetch(base + 'cns.json', { cache: 'no-cache' });
    if (!m.ok) throw new Error('El motor de Container Network Studio no está instalado en este servidor (falta cns/cns.json).');
    const { version } = await m.json() as { version: string };
    const g = globalThis as unknown as { Go?: new () => { importObject: WebAssembly.Imports; run(i: WebAssembly.Instance): Promise<void> }; cnsEngine?: Raw };
    if (!g.Go) await script(base + 'wasm_exec.js?v=' + version);
    const go = new g.Go!();
    const ready = new Promise<void>(r => window.addEventListener('cns-engine-ready', () => r(), { once: true }));
    const res = await fetch(base + 'cns.wasm?v=' + version);
    if (!res.ok) throw new Error('No se pudo descargar cns.wasm.');
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), go.importObject);
    void go.run(instance);
    await ready;
    return g.cnsEngine!;
  })().catch(e => { loading = null; throw e; });
  return loading;
}

export async function libcniValidate(text: string): Promise<LibcniReport> { return JSON.parse((await loadEngine()).validate(text)); }
export async function engineCapabilities(): Promise<{ runtime: { os: string; canExecutePlugins: boolean; operations: string[] }; versions: string[]; library: string }> { return JSON.parse((await loadEngine()).capabilities()); }

export const wasmAllocator: Allocator = {
  async allocate(req) { return JSON.parse((await loadEngine()).allocate(JSON.stringify(req))); },
};
