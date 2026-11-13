// The studio's firewall POLICY model: ordered allow/deny rules evaluated against a flow, plus analysis (contradictions, redundant
// and shadowed rules, risky openings) and a before/after comparison. This is a SIMULATION model, not iptables, nftables or
// firewalld: it changes nothing on any system. The CNI `firewall` plugin itself takes no rules (only backend, ingressPolicy and
// zone/chain names, see cniSchema.ts); the export says so instead of pretending to translate.
import type { FirewallRule, Protocol } from '../shared/models';
import { cidrContains, cidrOverlaps, parseCIDR, parseIP, type Cidr } from './ip';

export interface Flow { direction: 'ingress' | 'egress'; protocol: Exclude<Protocol, 'any'>; source: string; destination: string; sourcePort?: number; destinationPort?: number; }
export interface Decision { action: 'allow' | 'deny'; rule: FirewallRule | null; reason: string; }
type Endpoint = { any: true } | { any: false; cidr: Cidr };
interface PortRange { from: number; to: number; }

export function parseEndpoint(s: string): Endpoint | null {
  const t = String(s ?? '').trim().toLowerCase();
  if (t === '' || t === 'any' || t === '*') return { any: true };
  const c = parseCIDR(t.includes('/') ? t : (parseIP(t)?.family === 6 ? `${t}/128` : `${t}/32`));
  return c ? { any: false, cidr: c } : null;
}

export function parsePorts(s: string | undefined): PortRange | null | 'invalid' {
  const t = String(s ?? '').trim();
  if (t === '' || t === 'any' || t === '*') return null;
  const m = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(t);
  if (!m) return 'invalid';
  const from = Number(m[1]), to = Number(m[2] ?? m[1]);
  return from >= 1 && to <= 65535 && from <= to ? { from, to } : 'invalid';
}

/** Problems that make a rule unusable (shown next to the field). */
export function ruleErrors(r: FirewallRule): Record<string, string> {
  const e: Record<string, string> = {};
  if (!parseEndpoint(r.source)) e.source = 'Usa "any", una IP o un CIDR.';
  if (!parseEndpoint(r.destination)) e.destination = 'Usa "any", una IP o un CIDR.';
  const sp = parsePorts(r.sourcePort), dp = parsePorts(r.destinationPort);
  if (sp === 'invalid') e.sourcePort = 'Puerto 1–65535 o rango 1000-2000.';
  if (dp === 'invalid') e.destinationPort = 'Puerto 1–65535 o rango 1000-2000.';
  if ((r.protocol === 'icmp' || r.protocol === 'any') && (r.sourcePort || r.destinationPort)) e.destinationPort = 'Los puertos solo existen en TCP, UDP y SCTP.';
  const s = parseEndpoint(r.source), d = parseEndpoint(r.destination);
  if (s && d && !s.any && !d.any && s.cidr.family !== d.cidr.family) e.destination = 'Origen y destino deben ser de la misma familia (IPv4 o IPv6).';
  if (!Number.isInteger(r.priority) || r.priority < 0 || r.priority > 65535) e.priority = 'Prioridad entera 0–65535.';
  return e;
}

function endpointMatch(ep: Endpoint, addr: string): boolean {
  if (ep.any) return true;
  const a = parseIP(addr);
  return !!a && cidrContains(ep.cidr, a);
}
function portMatch(p: PortRange | null | 'invalid', port: number | undefined): boolean {
  if (p === null) return true;
  if (p === 'invalid' || port === undefined) return false;
  return port >= p.from && port <= p.to;
}

export function matches(r: FirewallRule, f: Flow): boolean {
  if (!r.enabled || Object.keys(ruleErrors(r)).length) return false;
  if (r.direction !== f.direction) return false;
  if (r.protocol !== 'any' && r.protocol !== f.protocol) return false;
  return endpointMatch(parseEndpoint(r.source)!, f.source) && endpointMatch(parseEndpoint(r.destination)!, f.destination)
    && portMatch(parsePorts(r.sourcePort), f.sourcePort) && portMatch(parsePorts(r.destinationPort), f.destinationPort);
}

/** Lower priority first; equal priority keeps the list order (that is the evaluation order the studio simulates). */
export function ordered(rules: FirewallRule[]): FirewallRule[] {
  return rules.map((r, i) => ({ r, i })).sort((a, b) => a.r.priority - b.r.priority || a.i - b.i).map(x => x.r);
}

export function evaluate(rules: FirewallRule[], defaultAction: 'allow' | 'deny', f: Flow): Decision {
  for (const r of ordered(rules)) if (matches(r, f)) return { action: r.action, rule: r, reason: `regla ${r.id} (prioridad ${r.priority})` };
  return { action: defaultAction, rule: null, reason: `ninguna regla coincide: acción por defecto (${defaultAction === 'allow' ? 'permitir' : 'denegar'})` };
}

// ---- analysis
function epCovers(a: Endpoint, b: Endpoint): boolean { return a.any || (!b.any && a.cidr.family === b.cidr.family && a.cidr.network <= b.cidr.network && a.cidr.last >= b.cidr.last); }
function epOverlap(a: Endpoint, b: Endpoint): boolean { return a.any || b.any || cidrOverlaps(a.cidr, b.cidr); }
function prCovers(a: PortRange | null | 'invalid', b: PortRange | null | 'invalid'): boolean { return a === null || (b !== null && a !== 'invalid' && b !== 'invalid' && a.from <= b.from && a.to >= b.to); }
function prOverlap(a: PortRange | null | 'invalid', b: PortRange | null | 'invalid'): boolean { return a === null || b === null || (a !== 'invalid' && b !== 'invalid' && a.from <= b.to && b.from <= a.to); }
function protoCovers(a: Protocol, b: Protocol): boolean { return a === 'any' || a === b; }
function protoOverlap(a: Protocol, b: Protocol): boolean { return a === 'any' || b === 'any' || a === b; }

/** a matches every flow b matches. */
export function covers(a: FirewallRule, b: FirewallRule): boolean {
  return a.direction === b.direction && protoCovers(a.protocol, b.protocol) && epCovers(parseEndpoint(a.source)!, parseEndpoint(b.source)!)
    && epCovers(parseEndpoint(a.destination)!, parseEndpoint(b.destination)!) && prCovers(parsePorts(a.sourcePort), parsePorts(b.sourcePort))
    && prCovers(parsePorts(a.destinationPort), parsePorts(b.destinationPort));
}
export function overlap(a: FirewallRule, b: FirewallRule): boolean {
  return a.direction === b.direction && protoOverlap(a.protocol, b.protocol) && epOverlap(parseEndpoint(a.source)!, parseEndpoint(b.source)!)
    && epOverlap(parseEndpoint(a.destination)!, parseEndpoint(b.destination)!) && prOverlap(parsePorts(a.sourcePort), parsePorts(b.sourcePort))
    && prOverlap(parsePorts(a.destinationPort), parsePorts(b.destinationPort));
}

export interface RuleIssue { id: string; kind: 'invalid' | 'contradiction' | 'shadowed' | 'redundant' | 'risk'; rule: string; other?: string; message: string; }
const RISKY_PORTS: Record<number, string> = { 22: 'SSH', 23: 'Telnet', 2375: 'API de Docker sin TLS', 2376: 'API de Docker', 3306: 'MySQL', 3389: 'RDP', 5432: 'PostgreSQL', 6379: 'Redis', 9200: 'Elasticsearch', 27017: 'MongoDB' };

export function analyze(rules: FirewallRule[], defaultAction: 'allow' | 'deny'): RuleIssue[] {
  const out: RuleIssue[] = [];
  const valid = rules.filter(r => r.enabled && !Object.keys(ruleErrors(r)).length);
  for (const r of rules) if (Object.keys(ruleErrors(r)).length) out.push({ id: 'CNS-FW-001', kind: 'invalid', rule: r.id, message: `La regla ${r.id} tiene campos no válidos y no se evalúa.` });
  const seq = ordered(valid);
  seq.forEach((b, j) => {
    for (let i = 0; i < j; i++) {
      const a = seq[i];
      if (!overlap(a, b)) continue;
      if (covers(a, b)) {
        out.push(a.action === b.action
          ? { id: 'CNS-FW-003', kind: 'redundant', rule: b.id, other: a.id, message: `La regla ${b.id} es redundante: ${a.id} ya ${a.action === 'allow' ? 'permite' : 'deniega'} todo lo que ella cubre.` }
          : { id: 'CNS-FW-004', kind: 'shadowed', rule: b.id, other: a.id, message: `La regla ${b.id} nunca se aplica: ${a.id} se evalúa antes y ${a.action === 'allow' ? 'permite' : 'deniega'} todo lo que ella cubre.` });
        return;
      }
      if (a.action !== b.action) {
        out.push({ id: 'CNS-FW-002', kind: 'contradiction', rule: b.id, other: a.id, message: a.priority === b.priority
          ? `Contradicción: ${a.id} y ${b.id} tienen la misma prioridad, se solapan y deciden distinto; el resultado depende del orden de la lista.`
          : `Contradicción parcial: parte del tráfico de ${b.id} lo decide antes ${a.id} con la acción contraria.` });
      }
    }
  });
  for (const r of valid) {
    const src = parseEndpoint(r.source)!, dp = parsePorts(r.destinationPort);
    if (r.action === 'allow' && r.direction === 'ingress' && src.any) {
      if (dp === null && r.protocol === 'any') out.push({ id: 'CNS-FW-005', kind: 'risk', rule: r.id, message: `La regla ${r.id} permite cualquier tráfico de entrada desde cualquier origen.` });
      for (const [p, name] of Object.entries(RISKY_PORTS)) if (dp && dp !== 'invalid' && Number(p) >= dp.from && Number(p) <= dp.to) out.push({ id: 'CNS-FW-006', kind: 'risk', rule: r.id, message: `La regla ${r.id} expone ${name} (puerto ${p}) a cualquier origen.` });
    }
  }
  if (defaultAction === 'allow' && !rules.some(r => r.enabled && r.action === 'deny')) out.push({ id: 'CNS-FW-007', kind: 'risk', rule: '*', message: 'La acción por defecto es permitir y no hay reglas de denegación: la política no restringe nada.' });
  return out;
}

export interface RuleDiff { added: FirewallRule[]; removed: FirewallRule[]; changed: { before: FirewallRule; after: FirewallRule; fields: string[] }[]; defaultChanged: boolean; }
export function diff(before: { defaultAction: string; rules: FirewallRule[] }, after: { defaultAction: string; rules: FirewallRule[] }): RuleDiff {
  const b = new Map(before.rules.map(r => [r.id, r])), a = new Map(after.rules.map(r => [r.id, r]));
  const changed: RuleDiff['changed'] = [];
  for (const [id, r] of a) {
    const old = b.get(id);
    if (!old) continue;
    const fields = (Object.keys({ ...old, ...r }) as (keyof FirewallRule)[]).filter(k => JSON.stringify(old[k] ?? '') !== JSON.stringify(r[k] ?? ''));
    if (fields.length) changed.push({ before: old, after: r, fields: fields as string[] });
  }
  return { added: after.rules.filter(r => !b.has(r.id)), removed: before.rules.filter(r => !a.has(r.id)), changed, defaultChanged: before.defaultAction !== after.defaultAction };
}

/** What the CNI firewall plugin could express of this policy (it cannot express the rules themselves). */
export function cniFirewallHint(rules: FirewallRule[], defaultAction: 'allow' | 'deny'): { ingressPolicy: 'open' | 'isolated'; note: string } {
  const isolating = defaultAction === 'deny' && rules.filter(r => r.enabled && r.direction === 'ingress' && r.action === 'allow').length === 0;
  return { ingressPolicy: isolating ? 'isolated' : 'open',
    note: 'El plugin CNI "firewall" no recibe reglas: solo permite el tráfico del contenedor en iptables/firewalld y aplica ingressPolicy (open, same-bridge o isolated). Las reglas de esta política son un modelo de simulación; aplicarlas en un sistema real necesita un adaptador verificado que esta herramienta no incluye.' };
}
