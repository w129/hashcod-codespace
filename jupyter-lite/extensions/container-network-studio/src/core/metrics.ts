// Metric sources for the Network Monitor. SimulatedSource generates traffic from the simulation (bounded by the bandwidth plugin
// limits of each network) and labels EVERY sample `origin: 'simulation'`; RuntimeSource reads real counters from the server
// extension's authorised adapter and is the only source allowed to emit `origin: 'runtime'`. Samples are kept in a ring buffer
// (MAX_SAMPLES); polling runs only while the monitor is open and started, and stops on close.
import type { Lease } from './simulationEngine';
import type { Topology } from '../shared/models';

export interface Sample { at: number; iface: string; network: string; rxBps: number; txBps: number; up: boolean; origin: 'simulation' | 'runtime'; }
export interface MonitorEvent { at: number; kind: 'start' | 'stop' | 'limit' | 'down' | 'error' | 'endpoint'; message: string; origin: 'simulation' | 'runtime' | 'monitor'; }
export interface MetricSource { readonly id: 'simulation' | 'runtime'; readonly label: string; sample(now: number): Promise<Sample[]>; }

export const MAX_SAMPLES = 600;
export const INTERVALS = [1000, 2000, 5000, 10000];

/** Deterministic pseudo-random generator, so a simulated run is reproducible from its seed. */
function mulberry32(seed: number): () => number { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class SimulatedSource implements MetricSource {
  readonly id = 'simulation' as const;
  readonly label = 'Simulación (métricas generadas por el simulador, no son reales)';
  private rnd: () => number;
  constructor(private topology: Topology, private leases: Lease[], seed = 42) { this.rnd = mulberry32(seed); }
  async sample(now: number): Promise<Sample[]> {
    return this.leases.filter(l => l.addresses.length).map(l => {
      const net = this.topology.networks.find(n => n.id === l.networkId);
      const capIn = net?.bandwidth?.ingressRate || 100_000_000, capOut = net?.bandwidth?.egressRate || 100_000_000;
      const wave = 0.5 + 0.5 * Math.sin(now / 7000 + l.ifName.length + l.container.length);
      return { at: now, iface: `${l.container}/${l.ifName}`, network: l.network, rxBps: Math.round(capIn * (0.05 + 0.6 * wave * this.rnd())), txBps: Math.round(capOut * (0.03 + 0.4 * (1 - wave) * this.rnd())), up: true, origin: 'simulation' as const };
    });
  }
}

export class RuntimeSource implements MetricSource {
  readonly id = 'runtime' as const;
  readonly label = 'Runtime (contadores reales del adaptador autorizado)';
  constructor(private fetchJson: (path: string) => Promise<unknown>) {}
  async sample(now: number): Promise<Sample[]> {
    const d = await this.fetchJson('metrics') as { interfaces?: { name: string; network?: string; rxBytes: number; txBytes: number; up: boolean }[] };
    const out: Sample[] = [];
    for (const i of d.interfaces ?? []) {
      const prev = this.last.get(i.name);
      this.last.set(i.name, { at: now, rx: i.rxBytes, tx: i.txBytes });
      if (!prev) continue;
      const dt = Math.max(1, (now - prev.at) / 1000);
      out.push({ at: now, iface: i.name, network: i.network ?? '', rxBps: Math.max(0, Math.round((i.rxBytes - prev.rx) * 8 / dt)), txBps: Math.max(0, Math.round((i.txBytes - prev.tx) * 8 / dt)), up: i.up, origin: 'runtime' });
    }
    return out;
  }
  private last = new Map<string, { at: number; rx: number; tx: number }>();
}

/** Ring buffer of samples with a hard size limit. */
export class SampleBuffer {
  private items: Sample[] = [];
  constructor(readonly limit = MAX_SAMPLES) {}
  push(s: Sample[]): void { this.items.push(...s); if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit); }
  all(): Sample[] { return this.items; }
  clear(): void { this.items = []; }
  get size(): number { return this.items.length; }
}

export function formatBps(n: number): string { const u = ['b/s', 'kb/s', 'Mb/s', 'Gb/s']; let i = 0; while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; } return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`; }
