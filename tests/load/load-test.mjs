#!/usr/bin/env node
// Prueba de carga sin dependencias (Node >= 18). Mide RPS, latencias p50/p95/p99 y errores por ruta.
//   node tests/load/load-test.mjs --base http://127.0.0.1:8099 --paths / /components/platform-tools.js --concurrency 20 --duration 10
// Solo contra entornos propios. En producción usa --concurrency bajos y avisa antes: es tráfico real.
import { performance } from 'node:perf_hooks';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def; };
const base = opt('--base', 'http://127.0.0.1:8099').replace(/\/$/, '');
const concurrency = Math.max(1, Number(opt('--concurrency', 10)));
const duration = Math.max(1, Number(opt('--duration', 10)));
const timeoutMs = Number(opt('--timeout', 15000));
const maxP95 = Number(opt('--max-p95', 0));          // ms; 0 = sin umbral
const maxErrorRate = Number(opt('--max-errors', 1)); // %; por defecto falla con >1 %
const pi = args.indexOf('--paths');
const paths = pi >= 0 ? args.slice(pi + 1).filter((a) => a.startsWith('/')) : ['/'];

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

async function runPath(path) {
  const latencies = []; let errors = 0; let total = 0; const statuses = {};
  const stopAt = performance.now() + duration * 1000;
  const worker = async () => {
    while (performance.now() < stopAt) {
      const t0 = performance.now();
      try {
        const res = await fetch(base + path, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
        await res.arrayBuffer();
        statuses[res.status] = (statuses[res.status] || 0) + 1;
        if (res.status >= 500) errors++;
      } catch { errors++; statuses.network = (statuses.network || 0) + 1; }
      latencies.push(performance.now() - t0); total++;
    }
  };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const secs = (performance.now() - t0) / 1000;
  latencies.sort((a, b) => a - b);
  return { path, requests: total, rps: +(total / secs).toFixed(1), p50: +pct(latencies, 50).toFixed(1), p95: +pct(latencies, 95).toFixed(1), p99: +pct(latencies, 99).toFixed(1),
    max: +(latencies.at(-1) || 0).toFixed(1), errorRate: +((errors / Math.max(1, total)) * 100).toFixed(2), statuses };
}

const results = [];
for (const p of paths) results.push(await runPath(p));
console.log(JSON.stringify({ base, concurrency, durationSeconds: duration, results }, null, 2));
const bad = results.filter((r) => r.errorRate > maxErrorRate || (maxP95 > 0 && r.p95 > maxP95));
if (bad.length) { console.error('Umbral superado en: ' + bad.map((r) => r.path).join(', ')); process.exit(1); }
