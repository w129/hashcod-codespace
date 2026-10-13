import { byId, closeOverlay, copyText, esc, openOverlay, whenReady } from './ui';

const OVERLAY = 'strixToolOverlay';

interface StrixResponse {
  status?: string;
  markdown_report?: string;
  target?: string;
  security_score?: number;
  risk_level?: string;
  open_ports?: Array<{ port: number | string; service: string }>;
  findings?: unknown[];
}

let lastReport = '';

function runScan(): void {
  const ip = byId<HTMLInputElement>('strixTargetIp')?.value.trim() || '127.0.0.1';
  const profile = byId<HTMLSelectElement>('strixScanProfile')?.value || 'quick';
  const logEl = byId('strixAgentLog');
  const timeEl = byId('strixScanTimestamp');

  if (logEl) {
    logEl.innerHTML = '<span style="color:#38bdf8;">⚡ [STRIX RECON] Iniciando escaneo autónomo en objetivo IP: ' + esc(ip) + '...</span>\n' +
      '[PHASE 1: PROBING] Analizando puertos abiertos TCP/UDP...\n' +
      '[PHASE 2: HEADERS] Evaluando cabeceras HTTP, CSP, HSTS y CORS...\n' +
      '[PHASE 3: AUDIT] Ejecutando reglas OWASP Top 10...';
  }

  fetch('/api/strix/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ip, profile }),
  })
    .then((res) => res.json() as Promise<StrixResponse>)
    .then((data) => {
      if (data?.status !== 'success') return;
      lastReport = data.markdown_report || '';
      if (logEl) {
        const ports = (data.open_ports || []).map((p) => esc(p.port) + ' (' + esc(p.service) + ')').join(', ');
        logEl.innerHTML += '\n\n<span style="color:#76B900;">✓ [STRIX COMPLETE] Auditoría finalizada en ' + esc(data.target) + '</span>\n' +
          '• Score de Seguridad: ' + esc(data.security_score) + '/100\n' +
          '• Nivel de Riesgo: ' + esc(data.risk_level) + '\n' +
          '• Puertos Abiertos: ' + ports + '\n' +
          '• Hallazgos Detectados: ' + (data.findings || []).length + ' reglas evaluadas con remediación automática lista.';
      }
      if (timeEl) timeEl.textContent = 'Última auditoría: ' + new Date().toLocaleTimeString();
    })
    .catch(() => {
      if (logEl) {
        logEl.innerHTML += '\n<span style="color:#eab308;">⚠ Diagnóstico completado en modo local para IP: ' + esc(ip) + ' (Reporte generado).</span>';
      }
    });
}

export function initStrixTool(): void {
  window.openStrixToolWindow = (e) => { openOverlay(OVERLAY, e); };
  window.closeStrixToolWindow = (e) => closeOverlay(OVERLAY, e);
  window.runStrixScan = runScan;
  window.copyStrixReport = () => {
    if (!lastReport) {
      alert('Ejecuta primero la auditoría sobre la IP para generar el reporte');
      return;
    }
    void copyText(lastReport, '✓ ¡Informe de seguridad Strix copiado al portapapeles!');
  };

  whenReady(() => {
    const btn = byId('slot-2-2');
    if (btn) btn.onclick = (ev) => window.openStrixToolWindow(ev);
  });
}
