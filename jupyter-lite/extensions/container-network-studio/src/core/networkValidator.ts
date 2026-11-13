// Two validators:
//  - validateCniText: a CNI configuration (list or single plugin) field by field against cniSchema.ts — JSON types, accepted values,
//    ranges, plugin order (chained plugins cannot go first), IPAM blocks and version-dependent fields. The official libcni parser
//    (Go → WebAssembly, src/integrations/cni.ts) runs on top of this; the two never contradict: this one only adds detail.
//  - validateTopology: a design (subnets, overlaps, duplicate addresses, ports, links) → Findings with stable ids.
import { CNI_VERSIONS, type Finding, type Topology } from '../shared/models';
import { COMMON, IPAM, LIST_FIELDS, PLUGINS, PLUGINS_VERSION, versionAtLeast, type FieldSpec } from './cniSchema';
import { cidrContains, cidrOverlaps, isIfName, isMAC, parseCIDR, parseIP, usableRange } from './ip';
import { parsePorts, ruleErrors } from './firewall';

export interface FieldIssue { path: string; severity: 'error' | 'warning'; message: string; }
export interface CniValidation { ok: boolean; parsed: unknown; list: boolean; issues: FieldIssue[]; }

const typeOf = (v: unknown): string => Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v === 'number' ? 'number' : typeof v;

function checkField(path: string, value: unknown, spec: FieldSpec, out: FieldIssue[]): void {
  const t = typeOf(value);
  const want = spec.type === 'map' ? 'object' : spec.type;
  if (!(t === want || (want === 'object' && t === 'object'))) {
    out.push({ path, severity: 'error', message: `Debe ser ${({ string: 'texto', boolean: 'true/false', integer: 'un número entero', object: 'un objeto', array: 'una lista', map: 'un objeto' } as Record<string, string>)[spec.type]}; es ${t}. El plugin no podría leer la configuración.` });
    return;
  }
  if (spec.enum && !spec.enum.includes(String(value))) out.push({ path, severity: 'error', message: `Valor no aceptado: «${value}». Acepta: ${spec.enum.filter(Boolean).join(', ')}.` });
  if (typeof value === 'number' && spec.min !== undefined && value < spec.min) out.push({ path, severity: 'error', message: `Mínimo ${spec.min}.` });
  if (typeof value === 'number' && spec.max !== undefined && value > spec.max) out.push({ path, severity: 'error', message: `Máximo ${spec.max}.` });
}

function lineOf(text: string, err: unknown): string {
  const m = /position (\d+)/.exec(String((err as Error)?.message ?? ''));
  if (!m) return '';
  const pos = Number(m[1]), before = text.slice(0, pos);
  return ` (línea ${before.split('\n').length}, columna ${pos - before.lastIndexOf('\n')})`;
}

function checkIpam(path: string, ipam: Record<string, unknown>, cniVersion: string, out: FieldIssue[]): void {
  const type = String(ipam.type ?? '');
  if (!type) { out.push({ path: `${path}.type`, severity: 'error', message: 'Falta el tipo de IPAM.' }); return; }
  const spec = IPAM[type];
  if (!spec) { out.push({ path: `${path}.type`, severity: 'warning', message: `IPAM «${type}» no es de ${PLUGINS_VERSION}: no se puede comprobar.` }); return; }
  for (const [k, v] of Object.entries(ipam)) {
    if (k === 'type') continue;
    if (spec.fields[k]) checkField(`${path}.${k}`, v, spec.fields[k], out);
    else out.push({ path: `${path}.${k}`, severity: 'warning', message: `${type} no lee «${k}»: se ignoraría.` });
  }
  if (type === 'host-local') {
    const sets: unknown[] = Array.isArray(ipam.ranges) ? ipam.ranges as unknown[] : [];
    if (typeof ipam.subnet === 'string') sets.unshift([{ subnet: ipam.subnet, rangeStart: ipam.rangeStart, rangeEnd: ipam.rangeEnd, gateway: ipam.gateway }]);
    if (!sets.length) out.push({ path: `${path}.ranges`, severity: 'error', message: 'host-local necesita al menos un rango (no IP ranges specified).' });
    sets.forEach((set, i) => {
      if (!Array.isArray(set) || !set.length) { out.push({ path: `${path}.ranges[${i}]`, severity: 'error', message: 'Cada conjunto de rangos es una lista con al menos un rango.' }); return; }
      set.forEach((r: Record<string, unknown>, j) => {
        const p = `${path}.ranges[${i}][${j}]`, c = parseCIDR(String(r?.subnet ?? ''));
        if (!c) { out.push({ path: `${p}.subnet`, severity: 'error', message: `Subred no válida: «${r?.subnet ?? ''}».` }); return; }
        if (c.hostBitsSet) out.push({ path: `${p}.subnet`, severity: 'warning', message: `${r.subnet} tiene bits de host; host-local usará ${c.text}.` });
        if (!usableRange(c)) out.push({ path: `${p}.subnet`, severity: 'error', message: `${c.text} es demasiado pequeña para host-local.` });
        for (const k of ['rangeStart', 'rangeEnd', 'gateway'] as const) {
          if (r[k] === undefined || r[k] === '') continue;
          const a = parseIP(String(r[k]));
          if (!a) out.push({ path: `${p}.${k}`, severity: 'error', message: `Dirección no válida: «${r[k]}».` });
          else if (!cidrContains(c, a)) out.push({ path: `${p}.${k}`, severity: k === 'gateway' ? 'warning' : 'error', message: k === 'gateway'
            ? `El gateway ${a.text} está fuera de ${c.text}. host-local lo acepta, pero los contenedores no lo alcanzarían por la subred.` : `${a.text} está fuera de ${c.text}.` });
        }
      });
    });
  }
  if (type === 'static') {
    const addrs = Array.isArray(ipam.addresses) ? ipam.addresses as Record<string, unknown>[] : [];
    const fam = { 4: 0, 6: 0 };
    addrs.forEach((a, i) => {
      const c = parseCIDR(String(a?.address ?? ''));
      if (!c) out.push({ path: `${path}.addresses[${i}].address`, severity: 'error', message: `Debe ir en notación CIDR (p. ej. 10.0.0.5/24): «${a?.address ?? ''}».` });
      else fam[c.family]++;
      if (a?.gateway !== undefined && !parseIP(String(a.gateway))) out.push({ path: `${path}.addresses[${i}].gateway`, severity: 'error', message: `Gateway no válido: «${a.gateway}».` });
    });
    if (!versionAtLeast(cniVersion, '0.3.0') && (fam[4] > 1 || fam[6] > 1)) out.push({ path: `${path}.addresses`, severity: 'error', message: `CNI ${cniVersion} no admite más de una dirección por familia.` });
  }
  if (Array.isArray(ipam.routes)) (ipam.routes as Record<string, unknown>[]).forEach((r, i) => {
    if (!parseCIDR(String(r?.dst ?? ''))) out.push({ path: `${path}.routes[${i}].dst`, severity: 'error', message: `Destino de ruta no válido: «${r?.dst ?? ''}».` });
    if (r?.gw !== undefined && !parseIP(String(r.gw))) out.push({ path: `${path}.routes[${i}].gw`, severity: 'error', message: `Gateway no válido: «${r.gw}».` });
  });
}

function checkPlugin(path: string, p: Record<string, unknown>, index: number, cniVersion: string, out: FieldIssue[]): void {
  const type = String(p.type ?? '');
  if (!type) { out.push({ path: `${path}.type`, severity: 'error', message: 'Cada plugin necesita "type".' }); return; }
  const spec = PLUGINS[type];
  if (!spec) { out.push({ path: `${path}.type`, severity: 'warning', message: `«${type}» no es un plugin de ${PLUGINS_VERSION}: se acepta, pero no se puede comprobar.` }); return; }
  if (spec.role === 'chained' && index === 0) out.push({ path: `${path}.type`, severity: 'error', message: `${type} debe ir encadenado después de un plugin de interfaz (el plugin falla con «must be called as chained plugin»).` });
  if (spec.role === 'interface' && index > 0) out.push({ path: `${path}.type`, severity: 'warning', message: `${type} crea una interfaz: normalmente va primero en la lista.` });
  for (const [k, v] of Object.entries(p)) {
    if (k === 'ipam' || k === 'dns' || k === 'type') continue;
    const s = spec.fields[k] ?? COMMON[k];
    if (s) checkField(`${path}.${k}`, v, s, out);
    else out.push({ path: `${path}.${k}`, severity: 'warning', message: `${type} (${PLUGINS_VERSION}) no lee «${k}»: se ignoraría.` });
  }
  for (const req of spec.requires ?? []) if (p[req] === undefined || p[req] === '') out.push({ path: `${path}.${req}`, severity: 'error', message: `${type} necesita «${req}».` });
  if (p.ipam && typeof p.ipam === 'object') {
    if (spec.role === 'chained') out.push({ path: `${path}.ipam`, severity: 'warning', message: `${type} no usa IPAM: se ignoraría.` });
    else checkIpam(`${path}.ipam`, p.ipam as Record<string, unknown>, cniVersion, out);
  } else if (['bridge', 'ptp', 'macvlan', 'ipvlan', 'vlan', 'host-device'].includes(type)) {
    out.push({ path: `${path}.ipam`, severity: 'warning', message: `Sin "ipam", ${type} crea la interfaz sin dirección IP.` });
  }
  if (type === 'host-device' && !['device', 'hwaddr', 'kernelpath', 'pciBusID'].some(k => p[k])) out.push({ path, severity: 'error', message: 'host-device necesita device, hwaddr, kernelpath o pciBusID.' });
  if (type === 'host-device' && typeof p.kernelpath === 'string' && p.kernelpath && !p.kernelpath.startsWith('/sys/devices/')) out.push({ path: `${path}.kernelpath`, severity: 'error', message: 'kernelpath debe ser absoluta y empezar por /sys/devices/.' });
  if (['macvlan', 'ipvlan', 'vlan', 'bridge'].includes(type) && typeof p[type === 'bridge' ? 'bridge' : 'master'] === 'string' && !isIfName(String(p[type === 'bridge' ? 'bridge' : 'master']))) out.push({ path: `${path}.${type === 'bridge' ? 'bridge' : 'master'}`, severity: 'error', message: 'Nombre de interfaz Linux no válido (1–15 caracteres, sin espacios ni «/»).' });
  for (const k of ['mac', 'hwaddr'] as const) if (typeof p[k] === 'string' && p[k] && !isMAC(String(p[k]))) out.push({ path: `${path}.${k}`, severity: 'error', message: 'MAC no válida (6 bytes, p. ej. 02:42:ac:11:00:02).' });
  if (type === 'bridge' && Array.isArray(p.vlanTrunk)) (p.vlanTrunk as Record<string, unknown>[]).forEach((t, i) => {
    const id = t?.id, mn = t?.minID, mx = t?.maxID;
    if (id !== undefined && !(Number.isInteger(id) && (id as number) >= 1 && (id as number) <= 4094)) out.push({ path: `${path}.vlanTrunk[${i}].id`, severity: 'error', message: 'incorrect trunk id parameter (1–4094).' });
    if ((mn === undefined) !== (mx === undefined)) out.push({ path: `${path}.vlanTrunk[${i}]`, severity: 'error', message: 'minID y maxID van juntos.' });
    if (Number.isInteger(mn) && Number.isInteger(mx) && (mn as number) > (mx as number)) out.push({ path: `${path}.vlanTrunk[${i}]`, severity: 'error', message: 'minID es mayor que maxID.' });
  });
  if (type === 'bandwidth') for (const dir of ['ingress', 'egress']) {
    const rate = Number(p[`${dir}Rate`] ?? 0), burst = Number(p[`${dir}Burst`] ?? 0);
    if (rate > 0 && burst === 0) out.push({ path: `${path}.${dir}Burst`, severity: 'error', message: 'if rate is set, burst must also be set.' });
    if (burst > 0 && rate === 0) out.push({ path: `${path}.${dir}Rate`, severity: 'error', message: 'if burst is set, rate must also be set.' });
  }
  if (type === 'portmap') {
    if (p.markMasqBit !== undefined && p.externalSetMarkChain !== undefined) out.push({ path: `${path}.markMasqBit`, severity: 'error', message: 'Cannot specify externalSetMarkChain and markMasqBit.' });
    const caps = p.capabilities as Record<string, unknown> | undefined;
    if (!caps?.portMappings) out.push({ path: `${path}.capabilities`, severity: 'warning', message: 'Sin capabilities.portMappings el runtime no le pasa puertos: portmap no publicaría nada.' });
  }
  if (type === 'sbr' && Array.isArray(p.gateways)) {
    const g = (p.gateways as unknown[]).map(x => parseIP(String(x)));
    if (g.length > 2) out.push({ path: `${path}.gateways`, severity: 'error', message: 'Como máximo dos gateways (uno IPv4 y uno IPv6).' });
    g.forEach((a, i) => { if (!a) out.push({ path: `${path}.gateways[${i}]`, severity: 'error', message: 'invalid static gateway IP address.' }); });
    if (g.filter(a => a?.family === 4).length > 1 || g.filter(a => a?.family === 6).length > 1) out.push({ path: `${path}.gateways`, severity: 'error', message: 'Un gateway por familia.' });
  }
  if (type === 'tuning' && p.sysctl && typeof p.sysctl === 'object') for (const k of Object.keys(p.sysctl as object)) if (!k.startsWith('net.')) out.push({ path: `${path}.sysctl.${k}`, severity: 'error', message: 'tuning solo admite sysctl de net.* (y solo las de su lista permitida).' });
}

export function validateCniText(text: string): CniValidation {
  const issues: FieldIssue[] = [];
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (e) { return { ok: false, parsed: null, list: false, issues: [{ path: '$', severity: 'error', message: `JSON no válido${lineOf(text, e)}: ${(e as Error).message}` }] }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, parsed, list: false, issues: [{ path: '$', severity: 'error', message: 'La configuración debe ser un objeto JSON.' }] };
  const o = parsed as Record<string, unknown>, list = 'plugins' in o;
  const v = String(o.cniVersion ?? '');
  if (!v) issues.push({ path: '$.cniVersion', severity: 'error', message: 'Falta cniVersion.' });
  else if (!(CNI_VERSIONS as readonly string[]).includes(v)) issues.push({ path: '$.cniVersion', severity: 'error', message: `cniVersion «${v}» no existe. Versiones: ${CNI_VERSIONS.join(', ')}.` });
  if (typeof o.name !== 'string' || !o.name) issues.push({ path: '$.name', severity: 'error', message: 'Falta el nombre de la red ("name").' });
  else if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(o.name)) issues.push({ path: '$.name', severity: 'error', message: 'El nombre debe empezar por letra o número y usar solo letras, números, _ . -' });
  if (list) {
    for (const [k, f] of Object.entries(LIST_FIELDS)) {
      if (!(k in o)) continue;
      if (typeOf(o[k]) !== f.type) issues.push({ path: `$.${k}`, severity: 'error', message: `Debe ser ${f.type}.` });
      if (v && !versionAtLeast(v, f.since)) issues.push({ path: `$.${k}`, severity: 'warning', message: `«${k}» es de CNI ${f.since}; con ${v} un runtime lo ignoraría.` });
    }
    for (const k of Object.keys(o)) if (!LIST_FIELDS[k]) issues.push({ path: `$.${k}`, severity: 'warning', message: `Las listas CNI no tienen «${k}»: se ignoraría.` });
    const plugins = Array.isArray(o.plugins) ? o.plugins as Record<string, unknown>[] : [];
    if (!plugins.length) issues.push({ path: '$.plugins', severity: 'error', message: 'La lista necesita al menos un plugin.' });
    const seen = new Map<string, number>();
    plugins.forEach((p, i) => {
      if (!p || typeof p !== 'object') { issues.push({ path: `$.plugins[${i}]`, severity: 'error', message: 'Cada plugin es un objeto.' }); return; }
      if ('cniVersion' in p && p.cniVersion !== v) issues.push({ path: `$.plugins[${i}].cniVersion`, severity: 'warning', message: 'libcni usa el cniVersion de la lista para todos los plugins.' });
      if ('name' in p && p.name !== o.name) issues.push({ path: `$.plugins[${i}].name`, severity: 'warning', message: 'libcni usa el nombre de la lista para todos los plugins.' });
      checkPlugin(`$.plugins[${i}]`, p, i, v, issues);
      const t = String(p.type ?? '');
      if (seen.has(t)) issues.push({ path: `$.plugins[${i}].type`, severity: 'warning', message: `${t} ya aparece en la posición ${seen.get(t)}.` });
      seen.set(t, i);
    });
  } else {
    checkPlugin('$', o, 0, v, issues);
  }
  return { ok: !issues.some(i => i.severity === 'error'), parsed, list, issues };
}

// ---- topology
export function validateTopology(t: Topology): Finding[] {
  const f: Finding[] = [];
  const add = (x: Omit<Finding, 'origin'>) => f.push({ origin: 'design', ...x });
  const names = new Map<string, string>();
  const subnets: { net: string; c: ReturnType<typeof parseCIDR> }[] = [];
  for (const n of t.networks) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(n.name)) add({ id: 'CNS-CFG-010', severity: 'error', category: 'config', component: n.name || n.id, message: 'Nombre de red no válido.', fix: 'Usa letras, números, _ . - y empieza por letra o número.' });
    if (names.has(n.name)) add({ id: 'CNS-CFG-011', severity: 'error', category: 'config', component: n.name, message: 'Hay dos redes con el mismo nombre.', fix: 'Cada red CNI necesita un nombre único.' });
    names.set(n.name, n.id);
    if (n.driver === 'vlan' && !(Number.isInteger(n.vlanId) && n.vlanId! >= 0 && n.vlanId! <= 4095)) add({ id: 'CNS-CFG-012', severity: 'error', category: 'config', component: n.name, message: 'El ID de VLAN debe estar entre 0 y 4095.' });
    if (n.driver === 'bridge' && n.vlanId !== undefined && !(Number.isInteger(n.vlanId) && n.vlanId >= 0 && n.vlanId <= 4094)) add({ id: 'CNS-CFG-012', severity: 'error', category: 'config', component: n.name, message: 'La VLAN del bridge debe estar entre 0 y 4094.' });
    if (['vlan', 'macvlan', 'ipvlan'].includes(n.driver) && n.master && !isIfName(n.master)) add({ id: 'CNS-CFG-013', severity: 'error', category: 'config', component: n.name, message: `«${n.master}» no es un nombre de interfaz Linux válido.` });
    if (n.ipam === 'host-local') {
      if (!n.ranges.length) add({ id: 'CNS-IP-001', severity: 'error', category: 'ip', component: n.name, message: 'host-local sin subred.', fix: 'Añade una subred en el IP Address Manager.' });
      n.ranges.flat().forEach(r => {
        const c = parseCIDR(r.subnet);
        if (!c) { add({ id: 'CNS-IP-002', severity: 'error', category: 'ip', component: n.name, message: `Subred no válida: ${r.subnet}.` }); return; }
        subnets.push({ net: n.name, c });
        if (r.gateway && !cidrContains(c, parseIP(r.gateway) ?? { family: 4, value: -1n, text: '' })) add({ id: 'CNS-IP-003', severity: 'warning', category: 'ip', component: n.name, message: `El gateway ${r.gateway} está fuera de ${c.text}.`, cause: 'host-local lo acepta, pero los contenedores no tendrían ruta al gateway.', fix: 'Usa una dirección dentro de la subred.' });
      });
    }
  }
  for (let i = 0; i < subnets.length; i++) for (let j = i + 1; j < subnets.length; j++) {
    const a = subnets[i], b = subnets[j];
    if (a.c && b.c && cidrOverlaps(a.c, b.c)) add({ id: 'CNS-IP-004', severity: 'error', category: 'ip', component: `${a.net} ↔ ${b.net}`, message: `Las subredes ${a.c.text} y ${b.c.text} se solapan.`, cause: 'Dos redes con direcciones en común producen rutas ambiguas y direcciones duplicadas.', fix: 'Usa subredes disjuntas (el IP Address Manager propone bloques libres).' });
  }
  const netIds = new Set(t.networks.map(n => n.id));
  const requested = new Map<string, string>();
  for (const node of t.nodes) {
    if (node.kind !== 'container') continue;
    if (!node.interfaces.length) add({ id: 'CNS-CON-001', severity: 'warning', category: 'connectivity', component: node.label, message: 'El contenedor no tiene interfaces: quedaría aislado (solo loopback).' });
    const ifn = new Set<string>();
    for (const i of node.interfaces) {
      if (!isIfName(i.name)) add({ id: 'CNS-CFG-014', severity: 'error', category: 'config', component: `${node.label}/${i.name}`, message: 'Nombre de interfaz no válido.' });
      if (ifn.has(i.name)) add({ id: 'CNS-CFG-015', severity: 'error', category: 'config', component: `${node.label}/${i.name}`, message: 'Dos interfaces con el mismo nombre en el contenedor.' });
      ifn.add(i.name);
      if (!netIds.has(i.networkId)) add({ id: 'CNS-CFG-016', severity: 'error', category: 'config', component: `${node.label}/${i.name}`, message: 'La interfaz apunta a una red que no existe.' });
      if (i.mac && !isMAC(i.mac)) add({ id: 'CNS-CFG-017', severity: 'error', category: 'config', component: `${node.label}/${i.name}`, message: `MAC no válida: ${i.mac}.` });
      if (i.requestedIP) {
        const a = parseIP(i.requestedIP), net = t.networks.find(n => n.id === i.networkId);
        if (!a) add({ id: 'CNS-IP-005', severity: 'error', category: 'ip', component: `${node.label}/${i.name}`, message: `Dirección pedida no válida: ${i.requestedIP}.` });
        else {
          if (requested.has(a.text)) add({ id: 'CNS-IP-006', severity: 'error', category: 'ip', component: `${node.label}/${i.name}`, message: `La dirección ${a.text} ya la pidió ${requested.get(a.text)}.`, cause: 'Dos interfaces con la misma IP.', fix: 'Deja una de ellas sin dirección fija para que la asigne IPAM.' });
          requested.set(a.text, `${node.label}/${i.name}`);
          if (net?.ipam === 'host-local' && !net.ranges.flat().some(r => { const c = parseCIDR(r.subnet); return c && cidrContains(c, a); })) add({ id: 'CNS-IP-007', severity: 'error', category: 'ip', component: `${node.label}/${i.name}`, message: `${a.text} no está en ningún rango de ${net.name}.`, cause: 'host-local no asigna direcciones fuera de sus rangos.' });
        }
      }
    }
  }
  const pm = new Map<string, string>();
  for (const m of t.portMappings) {
    const key = `${m.protocol}:${m.hostIP || '0.0.0.0'}:${m.hostPort}`;
    if (!(m.hostPort >= 1 && m.hostPort <= 65535)) add({ id: 'CNS-PORT-001', severity: 'error', category: 'config', component: `puerto ${m.hostPort}`, message: 'Invalid host port number.' });
    if (!(m.containerPort >= 1 && m.containerPort <= 65535)) add({ id: 'CNS-PORT-002', severity: 'error', category: 'config', component: `puerto ${m.containerPort}`, message: 'Invalid container port number.' });
    if (pm.has(key)) add({ id: 'CNS-PORT-003', severity: 'error', category: 'config', component: key, message: `El puerto ${m.hostPort}/${m.protocol} del host ya está publicado para ${pm.get(key)}.` });
    const c = t.nodes.find(n => n.id === m.containerId);
    pm.set(key, c && c.kind === 'container' ? c.label : m.containerId);
    if (!c) add({ id: 'CNS-PORT-004', severity: 'error', category: 'config', component: key, message: 'La publicación apunta a un contenedor que no existe.' });
    else if (c.kind === 'container' && !c.interfaces.some(i => t.networks.find(n => n.id === i.networkId)?.portMap)) add({ id: 'CNS-PORT-005', severity: 'warning', category: 'config', component: `${c.label}:${m.containerPort}`, message: 'Ninguna red del contenedor encadena portmap: la publicación no tendría efecto.', fix: 'Activa «Publicar puertos (portmap)» en su red.' });
  }
  t.firewall.rules.forEach(r => { const e = ruleErrors(r); if (Object.keys(e).length) add({ id: 'CNS-FW-001', severity: 'error', category: 'firewall', component: r.id, message: `Regla con campos no válidos: ${Object.values(e).join(' ')}` }); void parsePorts; });
  for (const l of t.links) if (!t.nodes.some(n => n.id === l.source) || !t.nodes.some(n => n.id === l.target)) add({ id: 'CNS-CFG-018', severity: 'error', category: 'config', component: l.id, message: 'Conexión con un extremo que ya no existe.' });
  return f;
}
