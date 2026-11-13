// Network Monitor: interface state and traffic per interface, bandwidth use against the bandwidth plugin limit, endpoint
// availability (published ports), events and the diagnostics history. Two sources, never mixed: SIMULATION (generated from the
// simulated design, every value labelled) and RUNTIME (real counters through the server extension's authorised adapter; offered
// only when a runtime is available). Polling starts only on «Iniciar», respects the chosen interval and stops on «Detener» and
// when the panel closes; samples live in a bounded ring buffer.
import { ToolPanel } from '../../ui/panel';
import { badge, button, clear, h, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import { icons } from '../../launcher/registerIcons';
import { formatBps, INTERVALS, RuntimeSource, SampleBuffer, SimulatedSource, type MetricSource, type MonitorEvent, type Sample } from '../../core/metrics';
import { tracePortMapping } from '../../core/simulationEngine';
import { api } from '../../shared/apiClient';
import { notify } from '../../shared/notifications';

export class NetworkMonitorPanel extends ToolPanel {
  private source: 'simulation' | 'runtime' = 'simulation';
  private interval = 2000;
  private timer: number | null = null;
  private buffer: SampleBuffer;
  private events: MonitorEvent[] = [];
  private live: HTMLElement | null = null;
  private src: MetricSource | null = null;
  private runtimeOk = false;
  constructor(studio: Studio) {
    super(studio, 'cns-network-monitor', 'Network Monitor', 'Estado de interfaces, tráfico, ancho de banda, endpoints y eventos', icons.monitor);
    this.interval = studio.settings.current.monitorIntervalMs;
    this.buffer = new SampleBuffer(studio.settings.current.monitorMaxSamples);
    void studio.runtimeStatus().then(s => { this.runtimeOk = s.mode === 'runtime' && s.adapters.some(a => a.available && a.operations.includes('metrics')); if (this.isAttached) this.rerender(); });
  }
  get running(): boolean { return this.timer !== null; }

  private log(kind: MonitorEvent['kind'], message: string, origin: MonitorEvent['origin']): void { this.events = [{ at: Date.now(), kind, message, origin }, ...this.events].slice(0, 200); }

  async start(): Promise<void> {
    if (this.running) return;
    if (this.source === 'runtime') {
      if (!this.runtimeOk) { notify.warn('No hay un runtime con métricas disponible: usa la fuente de simulación.'); return; }
      this.src = new RuntimeSource(p => api(p));
    } else {
      const sim = this.studio.simulation ?? await this.studio.simulate().catch(e => { notify.error((e as Error).message); return null; });
      if (!sim) return;
      this.src = new SimulatedSource(this.studio.topology, sim.leases, Date.now() & 0xffff);
    }
    this.buffer.clear();
    this.log('start', `Monitoreo iniciado · fuente: ${this.src.label} · cada ${this.interval / 1000} s · máximo ${this.buffer.limit} muestras`, 'monitor');
    const tick = async () => {
      try {
        const s = await this.src!.sample(Date.now());
        this.buffer.push(s);
        for (const x of s) if (!x.up) this.log('down', `${x.iface} sin enlace`, x.origin);
        if (this.buffer.size >= this.buffer.limit) this.log('limit', `Se alcanzó el límite de ${this.buffer.limit} muestras: se descartan las más antiguas.`, 'monitor');
      } catch (e) { this.log('error', `Error de la fuente: ${(e as Error).message}`, this.source); this.stop(); }
      this.drawLive();
    };
    void tick();
    this.timer = window.setInterval(() => void tick(), this.interval);
    this.rerender();
  }
  stop(): void {
    if (this.timer === null) return;
    window.clearInterval(this.timer); this.timer = null;
    this.log('stop', 'Monitoreo detenido.', 'monitor');
    if (this.isAttached) this.rerender();
  }

  render(): void {
    this.live = h('div', { class: 'cns-live', 'data-testid': 'cns-monitor-live' });
    const sim = this.studio.simulation, t = this.studio.topology;
    const endpoints = sim ? t.portMappings.map(m => { const tr = tracePortMapping(t, sim, m.hostPort, m.protocol); return [`${m.hostIP || '0.0.0.0'}:${m.hostPort}/${m.protocol}`, badge(tr.verdict === 'reachable' ? 'disponible (modelo)' : 'no disponible (modelo)', tr.verdict === 'reachable' ? 'ok' : 'error'), tr.cause ?? tr.hops.at(-1)?.evidence ?? '']; }) : [];
    clear(this.body,
      section('Fuente de métricas', h('div', { class: 'cns-row' },
        select([['simulation', 'Simulación'], ['runtime', this.runtimeOk ? 'Runtime (real)' : 'Runtime (no disponible)']], this.source, v => { if (this.running) this.stop(); this.source = v as 'simulation'; this.rerender(); }, { 'aria-label': 'Fuente', 'data-testid': 'cns-monitor-source', disabled: this.running }),
        select(INTERVALS.map(i => [String(i), `cada ${i / 1000} s`]), String(this.interval), v => { this.interval = Number(v); if (this.running) { this.stop(); void this.start(); } }, { 'aria-label': 'Frecuencia' }),
        this.running ? button('Detener', () => this.stop(), 'danger', { 'data-testid': 'cns-monitor-stop' }) : button('Iniciar', () => void this.start(), 'primary', { 'data-testid': 'cns-monitor-start' }),
        this.running ? badge('en curso', 'ok') : badge('detenido', 'muted')),
        h('p', { class: 'cns-notice ' + (this.source === 'simulation' ? 'cns-notice--sim' : 'cns-notice--real'), role: 'note' }, this.source === 'simulation'
          ? 'Fuente: SIMULACIÓN. Las cifras las genera el simulador a partir del diseño (limitadas por el plugin bandwidth de cada red). No son tráfico real.'
          : 'Fuente: RUNTIME. Contadores reales leídos por el adaptador autorizado de la extensión de servidor.')),
      this.live,
      section('Disponibilidad de endpoints publicados', endpoints.length ? table(['Endpoint', 'Estado', 'Evidencia'], endpoints, { 'data-testid': 'cns-monitor-endpoints' }) : h('p', { class: 'cns-muted' }, sim ? 'El diseño no publica puertos.' : 'Simula el diseño para evaluar los endpoints.')),
      section('Eventos', h('ol', { class: 'cns-events', 'data-testid': 'cns-monitor-events' }, ...(this.events.length ? this.events.slice(0, 40).map(e => h('li', null, h('time', null, new Date(e.at).toLocaleTimeString()), ' ', badge(e.origin === 'simulation' ? 'sim.' : e.origin === 'runtime' ? 'real' : 'monitor', e.origin === 'simulation' ? 'sim' : e.origin === 'runtime' ? 'real' : 'muted'), ' ', e.message)) : [h('li', { class: 'cns-muted' }, 'Sin eventos.')]))),
      section('Historial de diagnósticos', this.studio.runs.length ? table(['Fecha', 'Errores', 'Avisos', 'Fuente'], this.studio.runs.slice(0, 8).map(r => [new Date(r.at).toLocaleString(), String(r.summary.error), String(r.summary.warning), r.source])) : h('p', { class: 'cns-muted' }, 'Ejecuta diagnósticos en el Network Diagnostics Center.')));
    this.drawLive();
  }

  private drawLive(): void {
    if (!this.live) return;
    const all = this.buffer.all();
    if (!all.length) { clear(this.live, h('div', { class: 'cns-empty' }, this.running ? 'Esperando la primera muestra…' : 'Pulsa «Iniciar» para empezar a medir.')); return; }
    const byIf = new Map<string, Sample[]>();
    for (const s of all) (byIf.get(s.iface) ?? byIf.set(s.iface, []).get(s.iface)!).push(s);
    const t = this.studio.topology;
    const rows = [...byIf.entries()].map(([iface, ss]) => {
      const last = ss[ss.length - 1];
      const limit = t.networks.find(n => n.name === last.network)?.bandwidth?.ingressRate || 0;
      const use = limit ? Math.min(100, Math.round(last.rxBps / limit * 100)) : null;
      return [iface, last.network, badge(last.up ? 'activa' : 'caída', last.up ? 'ok' : 'error'), formatBps(last.rxBps), formatBps(last.txBps),
        use === null ? h('span', { class: 'cns-muted' }, 'sin límite (bandwidth)') : h('span', { class: 'cns-meter', role: 'meter', 'aria-valuenow': use, 'aria-valuemin': 0, 'aria-valuemax': 100, title: `${use}% de ${formatBps(limit)}` }, h('span', { style: `width:${use}%` }), `${use}%`),
        this.spark(ss.map(x => x.rxBps)), badge(last.origin === 'simulation' ? 'simulada' : 'real', last.origin === 'simulation' ? 'sim' : 'real')];
    });
    clear(this.live, section(`Interfaces (${byIf.size}) · ${this.buffer.size} muestras`, table(['Interfaz', 'Red', 'Estado', 'Entrante', 'Saliente', 'Uso de ancho de banda', 'Tendencia', 'Origen'], rows)));
  }

  private spark(v: number[]): SVGSVGElement {
    const w = 120, hgt = 28, pts = v.slice(-30), max = Math.max(1, ...pts);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`); svg.setAttribute('width', String(w)); svg.setAttribute('height', String(hgt)); svg.setAttribute('class', 'cns-spark'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    p.setAttribute('points', pts.map((x, i) => `${(i / Math.max(1, pts.length - 1)) * w},${hgt - 2 - (x / max) * (hgt - 4)}`).join(' '));
    svg.append(p); return svg;
  }

  protected onBeforeDetach(): void { /* keep running only while visible in the main area */ }
  dispose(): void { this.stop(); super.dispose(); }
}
