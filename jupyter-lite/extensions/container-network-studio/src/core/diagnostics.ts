// The diagnostics catalogue (stable ids, shared with the Go engine's internal/diagnostics) and the run model of the Network
// Diagnostics Center: a run gathers findings from every analyser with the real time it ran; runs can be classified, compared
// (by fingerprint: id + component) and exported as JSON or Markdown.
import type { Finding, Severity } from '../shared/models';

export const CATALOG: Record<string, string> = {
  'CNS-CFG-001': 'JSON no válido', 'CNS-CFG-002': 'libcni rechazó la configuración', 'CNS-CFG-003': 'Versión CNI desconocida',
  'CNS-CFG-010': 'Nombre de red no válido', 'CNS-CFG-011': 'Nombre de red duplicado', 'CNS-CFG-012': 'VLAN fuera de rango', 'CNS-CFG-013': 'Interfaz master no válida',
  'CNS-CFG-014': 'Nombre de interfaz no válido', 'CNS-CFG-015': 'Interfaz duplicada', 'CNS-CFG-016': 'Interfaz sin red', 'CNS-CFG-017': 'MAC no válida', 'CNS-CFG-018': 'Conexión rota',
  'CNS-CFG-020': 'Campo de plugin no válido', 'CNS-CFG-021': 'Campo ignorado por el plugin',
  'CNS-IP-001': 'Red sin subred', 'CNS-IP-002': 'Subred no válida', 'CNS-IP-003': 'Gateway fuera de la subred', 'CNS-IP-004': 'Subredes solapadas',
  'CNS-IP-005': 'Dirección pedida no válida', 'CNS-IP-006': 'Dirección duplicada', 'CNS-IP-007': 'Dirección fuera de rango', 'CNS-IP-008': 'Falta dirección estática',
  'CNS-IPAM-001': 'host-local rechazó la configuración', 'CNS-IPAM-002': 'Rango agotado', 'CNS-IPAM-003': 'host-local no pudo asignar',
  'CNS-PORT-001': 'Puerto de host no válido', 'CNS-PORT-002': 'Puerto de contenedor no válido', 'CNS-PORT-003': 'Puerto de host duplicado', 'CNS-PORT-004': 'Publicación huérfana', 'CNS-PORT-005': 'Publicación sin portmap',
  'CNS-FW-001': 'Regla no válida', 'CNS-FW-002': 'Reglas contradictorias', 'CNS-FW-003': 'Regla redundante', 'CNS-FW-004': 'Regla ensombrecida', 'CNS-FW-005': 'Entrada abierta a todo',
  'CNS-FW-006': 'Servicio sensible expuesto', 'CNS-FW-007': 'Política sin restricciones',
  'CNS-CON-001': 'Contenedor aislado', 'CNS-CON-002': 'Destino inaccesible según el modelo', 'CNS-CON-003': 'Conectividad indeterminada',
  'CNS-RT-001': 'Runtime no disponible', 'CNS-RT-002': 'Adaptador con error',
};

export interface Run { id: string; at: string; durationMs: number; source: string; findings: Finding[]; summary: Record<Severity, number>; }

export function summarize(f: Finding[]): Record<Severity, number> {
  return { error: f.filter(x => x.severity === 'error').length, warning: f.filter(x => x.severity === 'warning').length, info: f.filter(x => x.severity === 'info').length };
}

export function makeRun(findings: Finding[], startedAt: number, source: string): Run {
  const now = Date.now();
  const sorted = [...findings].sort((a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id) || a.component.localeCompare(b.component));
  return { id: `run-${new Date(now).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date(now).toISOString(), durationMs: now - startedAt, source, findings: sorted, summary: summarize(sorted) };
}
const rank = (s: Severity) => ({ error: 0, warning: 1, info: 2 })[s];
export const fingerprint = (f: Finding) => `${f.id}|${f.component}`;

export function byCategory(f: Finding[]): Record<string, Finding[]> {
  const out: Record<string, Finding[]> = {};
  for (const x of f) (out[x.category] ??= []).push(x);
  return out;
}

export function compare(older: Run, newer: Run): { fixed: Finding[]; added: Finding[]; kept: Finding[] } {
  const a = new Set(older.findings.map(fingerprint)), b = new Set(newer.findings.map(fingerprint));
  return { fixed: older.findings.filter(f => !b.has(fingerprint(f))), added: newer.findings.filter(f => !a.has(fingerprint(f))), kept: newer.findings.filter(f => a.has(fingerprint(f))) };
}

export function toJSON(run: Run, topologyName: string): string {
  return JSON.stringify({ schema: 'hashcod.cns/diagnostics', version: 1, topology: topologyName, ...run }, null, 2) + '\n';
}

const esc = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function toMarkdown(run: Run, topologyName: string): string {
  const lines = [`# Diagnóstico de red — ${topologyName}`, '', `- Ejecución: \`${run.id}\``, `- Fecha: ${run.at}`, `- Duración: ${run.durationMs} ms`, `- Fuente: ${run.source}`,
    `- Resultado: ${run.summary.error} errores, ${run.summary.warning} avisos, ${run.summary.info} informativos`, '',
    '> Los resultados de simulación describen el modelo lógico, no la red real. Que el modelo no encuentre conflictos no prueba que la red sea segura.', ''];
  if (!run.findings.length) lines.push('Sin incidencias.');
  else {
    lines.push('| Severidad | Id | Categoría | Componente | Mensaje | Causa probable | Acción recomendada | Origen |', '|---|---|---|---|---|---|---|---|');
    for (const f of run.findings) lines.push(`| ${f.severity} | ${f.id} | ${f.category} | ${esc(f.component)} | ${esc(f.message)} | ${esc(f.cause ?? '')} | ${esc(f.fix ?? '')} | ${f.origin} |`);
  }
  return lines.join('\n') + '\n';
}
