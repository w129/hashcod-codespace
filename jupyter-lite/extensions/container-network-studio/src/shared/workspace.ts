// The studio's shared state: the current design (topology), its file, the last simulation, diagnostic runs and the runtime mode.
// All eight tools look at the same Studio, so a network drawn in the designer is the one the IP manager, the firewall, the
// simulator and the diagnostics see. Changes are signalled; the last design is also kept as a draft in this browser.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { Signal } from '@lumino/signaling';
import { emptyTopology, type Topology } from './models';
import { deserialize, PROJECT_EXT, serialize } from '../core/topologyManager';
import type { Simulation } from '../core/simulationEngine';
import { simulateAddresses } from '../core/simulationEngine';
import type { Run } from '../core/diagnostics';
import { detectRuntime, type RuntimeStatus } from '../core/runtimeDetector';
import { wasmAllocator } from '../integrations/cni';
import { Files, safeName } from '../integrations/jupyterlab';
import { SettingsStore } from './settings';

const DRAFT = 'cns:draft:v1', RUNS = 'cns:runs:v1', MAX_RUNS = 30;
function store<T>(key: string, value?: T): T | null {
  try { if (value === undefined) { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : null; } localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
  return null;
}

export class Studio {
  readonly changed = new Signal<this, string>(this);
  readonly files: Files;
  topology: Topology;
  path: string | null = null;
  dirty = false;
  simulation: Simulation | null = null;
  runs: Run[] = store<Run[]>(RUNS) ?? [];
  firewallBaseline: Topology['firewall'] | null = null;
  private runtime: Promise<RuntimeStatus> | null = null;

  constructor(readonly app: JupyterFrontEnd, readonly settings: SettingsStore) {
    this.files = new Files(app);
    const draft = store<string>(DRAFT);
    const d = draft ? deserialize(draft) : null;
    this.topology = d && d.ok ? d.topology : emptyTopology('Mi red de contenedores');
  }

  /** Mutate the design; every tool is notified and the simulation is marked stale. */
  update(reason: string, fn: (t: Topology) => void): void {
    fn(this.topology);
    this.topology.updatedAt = new Date().toISOString();
    this.dirty = true;
    this.simulation = null;
    store(DRAFT, serialize(this.topology));
    this.changed.emit(reason);
  }
  replace(t: Topology, path: string | null, reason = 'open'): void {
    this.topology = t; this.path = path; this.dirty = false; this.simulation = null; this.firewallBaseline = null;
    store(DRAFT, serialize(t));
    this.changed.emit(reason);
  }

  defaultPath(): string { return `${this.settings.current.projectFolder}/${safeName(this.topology.name, 'red')}${PROJECT_EXT}`; }
  async save(path = this.path ?? this.defaultPath()): Promise<string> {
    const p = await this.files.write(path, serialize(this.topology));
    this.path = p; this.dirty = false; this.changed.emit('saved'); return p;
  }
  async open(path: string): Promise<{ migrated: boolean }> {
    const r = deserialize(await this.files.read(path));
    if (!r.ok) throw new Error(r.error);
    this.replace(r.topology, path);
    return { migrated: r.migrated };
  }
  async listProjects(): Promise<string[]> { return this.files.list(this.settings.current.projectFolder, PROJECT_EXT); }

  async simulate(): Promise<Simulation> {
    this.simulation = await simulateAddresses(this.topology, wasmAllocator);
    this.changed.emit('simulated');
    return this.simulation;
  }

  runtimeStatus(refresh = false): Promise<RuntimeStatus> {
    if (refresh || !this.runtime) this.runtime = detectRuntime();
    return this.runtime;
  }

  addRun(r: Run): void { this.runs = [r, ...this.runs].slice(0, MAX_RUNS); store(RUNS, this.runs); this.changed.emit('diagnostics'); }
  clearRuns(): void { this.runs = []; store(RUNS, this.runs); this.changed.emit('diagnostics'); }
}
