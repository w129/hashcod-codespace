// Network Designer: the visual editor (React Flow, MIT, github.com/xyflow/xyflow) of the shared design. Containers, networks and
// external hosts are nodes; a container dragged onto a network becomes an ATTACHMENT (an interface of the container on that
// network), a network joined to another network or to an external host becomes a logical ROUTE. Every link is a logical element
// of the design: drawing it does not connect anything real. The inspector edits the selected element; the validation panel runs
// the topology validator live; networks export as CNI lists only when they validate.
import * as React from 'react';
import { Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, type Connection, type Edge, type Node, type NodeChange } from '@xyflow/react';
import { CNI_VERSIONS, defaultNetwork, newId, type ContainerNode, type ExternalNode, type NetworkDriver, type NetworkSpec, type Topology } from '../../shared/models';
import type { Studio } from '../../shared/workspace';
import { attach, detach, exportNetwork, importConfList, removeNode, serialize } from '../../core/topologyManager';
import { validateTopology } from '../../core/networkValidator';
import { parseCIDR } from '../../core/ip';
import { nodeTypes, type CNodeData } from './nodes';
import { download, pickFile } from '../../ui/dom';
import { containerArt, emptyScene, externalArt, networkArt } from '../../ui/art';
import { notify } from '../../shared/notifications';
import { safeName } from '../../integrations/jupyterlab';

const DRIVERS: [NetworkDriver, string][] = [['bridge', 'Bridge'], ['macvlan', 'MACVLAN'], ['ipvlan', 'IPvLAN'], ['ptp', 'Punto a punto (ptp)'], ['vlan', 'VLAN'], ['host-device', 'Host device'], ['dummy', 'Dummy'], ['loopback', 'Loopback']];

function useStudio(studio: Studio): number {
  const [v, setV] = React.useState(0);
  React.useEffect(() => { const f = () => setV(x => x + 1); studio.changed.connect(f); return () => { studio.changed.disconnect(f); }; }, [studio]);
  return v;
}

function freeSubnet(t: Topology): string {
  const used = t.networks.flatMap(n => n.ranges.flat().map(r => parseCIDR(r.subnet))).filter(Boolean);
  for (let i = 10; i < 250; i += 10) { const s = `10.${i}.0.0/24`, c = parseCIDR(s)!; if (!used.some(u => u!.family === 4 && u!.network <= c.last && c.network <= u!.last)) return s; }
  return '10.250.0.0/24';
}

function nodeData(t: Topology, n: Topology['nodes'][number], studio: Studio): CNodeData {
  if (n.kind === 'container') {
    const lines = n.interfaces.map(i => {
      const net = t.networks.find(x => x.id === i.networkId);
      const lease = studio.simulation?.leases.find(l => l.containerId === n.id && l.ifName === i.name);
      return `${i.name} → ${net?.name ?? '?'}${lease?.addresses.length ? ' · ' + lease.addresses.join(' ') + ' (sim.)' : i.requestedIP ? ' · pide ' + i.requestedIP : ''}`;
    });
    return { label: n.label, sub: n.image || 'contenedor (diseño)', lines, state: studio.simulation ? (studio.simulation.leases.some(l => l.containerId === n.id && l.error) ? 'blocked' : 'ok') : 'idle' };
  }
  if (n.kind === 'network') {
    const net = t.networks.find(x => x.id === n.networkId);
    return { label: net?.name ?? '?', sub: `${net?.driver ?? ''}${net?.driver === 'bridge' ? ' · ' + (net.bridge || 'cni0') : net?.master ? ' · ' + net.master : ''}`, driver: net?.driver,
      lines: net ? (net.ipam === 'host-local' ? net.ranges.flat().map(r => r.subnet) : [net.ipam === 'none' ? 'sin IPAM' : `IPAM ${net.ipam}`]) : [] };
  }
  return { label: n.label, sub: n.address || 'host externo', lines: [] };
}

function Field({ label, children, error, hint }: { label: string; children: React.ReactNode; error?: string; hint?: string }) {
  return <label className={`cns-field${error ? ' cns-field--error' : ''}`}><span className="cns-field__label">{label}</span>{children}{error ? <em className="cns-field__error" role="alert">{error}</em> : hint ? <small className="cns-field__hint">{hint}</small> : null}</label>;
}
const num = (s: string) => (s.trim() === '' ? undefined : Number(s));

function NetworkInspector({ studio, net }: { studio: Studio; net: NetworkSpec }) {
  const set = (fn: (n: NetworkSpec) => void) => studio.update('designer', t => { const n = t.networks.find(x => x.id === net.id); if (n) fn(n); });
  const out = exportNetwork(net);
  return <div className="cns-form">
    <Field label="Nombre de la red CNI"><input className="cns-input" value={net.name} onChange={e => set(n => { n.name = e.target.value; })} /></Field>
    <Field label="Tipo"><input className="cns-input" value={DRIVERS.find(d => d[0] === net.driver)?.[1] ?? net.driver} readOnly /></Field>
    <Field label="cniVersion"><select className="cns-input" value={net.cniVersion} onChange={e => set(n => { n.cniVersion = e.target.value; })}>{CNI_VERSIONS.map(v => <option key={v}>{v}</option>)}</select></Field>
    {net.driver === 'bridge' && <>
      <Field label="Puente (bridge)"><input className="cns-input" value={net.bridge ?? ''} onChange={e => set(n => { n.bridge = e.target.value; })} /></Field>
      <label className="cns-check"><input type="checkbox" checked={!!net.isGateway} onChange={e => set(n => { n.isGateway = e.target.checked; })} /> isGateway (el puente lleva la IP de gateway)</label>
      <label className="cns-check"><input type="checkbox" checked={!!net.ipMasq} onChange={e => set(n => { n.ipMasq = e.target.checked; })} /> ipMasq (NAT de salida)</label>
      <Field label="VLAN del puerto (0–4094, vacío = sin VLAN)"><input className="cns-input" inputMode="numeric" value={net.vlanId ?? ''} onChange={e => set(n => { n.vlanId = num(e.target.value); })} /></Field>
    </>}
    {(net.driver === 'macvlan' || net.driver === 'ipvlan' || net.driver === 'vlan') && <Field label="Interfaz master del host"><input className="cns-input" value={net.master ?? ''} onChange={e => set(n => { n.master = e.target.value; })} /></Field>}
    {net.driver === 'macvlan' && <Field label="Modo"><select className="cns-input" value={net.mode ?? 'bridge'} onChange={e => set(n => { n.mode = e.target.value; })}>{['bridge', 'private', 'vepa', 'passthru'].map(m => <option key={m}>{m}</option>)}</select></Field>}
    {net.driver === 'ipvlan' && <Field label="Modo"><select className="cns-input" value={net.mode ?? 'l2'} onChange={e => set(n => { n.mode = e.target.value; })}>{['l2', 'l3', 'l3s'].map(m => <option key={m}>{m}</option>)}</select></Field>}
    {net.driver === 'vlan' && <Field label="ID de VLAN (0–4095)"><input className="cns-input" inputMode="numeric" value={net.vlanId ?? ''} onChange={e => set(n => { n.vlanId = num(e.target.value); })} /></Field>}
    {net.driver === 'ptp' && <label className="cns-check"><input type="checkbox" checked={!!net.ipMasq} onChange={e => set(n => { n.ipMasq = e.target.checked; })} /> ipMasq (NAT de salida)</label>}
    {net.driver === 'host-device' && <Field label="Dispositivo del host"><input className="cns-input" value={net.device ?? ''} onChange={e => set(n => { n.device = e.target.value; })} /></Field>}
    <Field label="MTU (vacío = la del sistema)"><input className="cns-input" inputMode="numeric" value={net.mtu ?? ''} onChange={e => set(n => { n.mtu = num(e.target.value); })} /></Field>
    <Field label="IPAM"><select className="cns-input" value={net.ipam} onChange={e => set(n => { n.ipam = e.target.value as NetworkSpec['ipam']; })}><option value="host-local">host-local</option><option value="static">static</option><option value="dhcp">dhcp</option><option value="none">sin IPAM</option></select></Field>
    {net.ipam === 'host-local' && <Field label="Subred" hint="El IP Address Manager edita rangos, gateways y reservas."><input className="cns-input" value={net.ranges[0]?.[0]?.subnet ?? ''} onChange={e => set(n => { if (!n.ranges.length) n.ranges.push([{ subnet: '' }]); n.ranges[0][0].subnet = e.target.value; })} /></Field>}
    <label className="cns-check"><input type="checkbox" checked={net.portMap} onChange={e => set(n => { n.portMap = e.target.checked; })} /> Publicar puertos (encadena portmap)</label>
    <Field label="Plugin firewall"><select className="cns-input" value={net.firewall ? `${net.firewall.backend}:${net.firewall.ingressPolicy}` : ''} onChange={e => set(n => { const [b, p] = e.target.value.split(':'); n.firewall = b ? { backend: b as 'iptables', ingressPolicy: p as 'open' } : undefined; })}>
      <option value="">No encadenar</option>{['iptables', 'firewalld'].flatMap(b => ['open', 'same-bridge', 'isolated'].map(p => <option key={b + p} value={`${b}:${p}`}>{b} · ingressPolicy {p}</option>))}</select></Field>
    <details className="cns-details"><summary>CNI que se exportaría</summary>{out.ok ? <pre className="cns-pre" data-testid="cns-designer-cni">{out.text}</pre> : <ul className="cns-issues">{out.errors.map((e, i) => <li key={i} className="is-error">{e}</li>)}</ul>}</details>
  </div>;
}

function ContainerInspector({ studio, c }: { studio: Studio; c: ContainerNode }) {
  const set = (fn: (n: ContainerNode) => void) => studio.update('designer', t => { const n = t.nodes.find(x => x.id === c.id); if (n && n.kind === 'container') fn(n); });
  const t = studio.topology;
  return <div className="cns-form">
    <Field label="Nombre del contenedor"><input className="cns-input" value={c.label} onChange={e => set(n => { n.label = e.target.value; })} /></Field>
    <Field label="Imagen (opcional, solo descriptiva)"><input className="cns-input" value={c.image ?? ''} placeholder="nginx:1.27" onChange={e => set(n => { n.image = e.target.value; })} /></Field>
    <Field label="Puertos en los que escucha (simulador)" hint="Separados por comas, p. ej. 80, 443"><input className="cns-input" value={c.ports.join(', ')} onChange={e => set(n => { n.ports = e.target.value.split(/[,\s]+/).map(Number).filter(p => Number.isInteger(p) && p > 0 && p < 65536); })} /></Field>
    <h4 className="cns-subtitle">Interfaces</h4>
    {!c.interfaces.length && <p className="cns-muted">Arrastra desde el contenedor hasta una red para crear una interfaz.</p>}
    {c.interfaces.map(i => <fieldset key={i.name + i.networkId} className="cns-fieldset"><legend>{i.name} → {t.networks.find(n => n.id === i.networkId)?.name}</legend>
      <Field label="Nombre"><input className="cns-input" value={i.name} onChange={e => set(n => { const x = n.interfaces.find(y => y.networkId === i.networkId); if (x) x.name = e.target.value; })} /></Field>
      <Field label="IP pedida (opcional)"><input className="cns-input" value={i.requestedIP ?? ''} placeholder="automática" onChange={e => set(n => { const x = n.interfaces.find(y => y.networkId === i.networkId); if (x) x.requestedIP = e.target.value.trim() || undefined; })} /></Field>
      <Field label="MAC (opcional)"><input className="cns-input" value={i.mac ?? ''} onChange={e => set(n => { const x = n.interfaces.find(y => y.networkId === i.networkId); if (x) x.mac = e.target.value.trim() || undefined; })} /></Field>
    </fieldset>)}
  </div>;
}

function Designer({ studio }: { studio: Studio }) {
  useStudio(studio);
  const t = studio.topology;
  const [selected, setSelected] = React.useState<{ kind: 'node' | 'edge'; id: string } | null>(null);
  const [driver, setDriver] = React.useState<NetworkDriver>('bridge');
  const [projects, setProjects] = React.useState<string[] | null>(null);
  const [, force] = React.useState(0);
  // React Flow 12 (controlled) measures each node and reports it in onNodesChange: the size must go back into the nodes, or
  // handles have no bounds and connections cannot find their target.
  const measured = React.useRef(new Map<string, { width: number; height: number }>());
  const findings = validateTopology(t);

  const nodes: Node[] = t.nodes.map(n => ({ id: n.id, type: n.kind, position: { x: n.x, y: n.y }, data: nodeData(t, n, studio), selected: selected?.kind === 'node' && selected.id === n.id, measured: measured.current.get(n.id) }));
  const edges: Edge[] = t.links.map(l => ({ id: l.id, source: l.source, target: l.target, label: l.kind === 'route' ? 'ruta lógica' : l.ifName, className: `cns-edge cns-edge--${l.kind}`, animated: false,
    selected: selected?.kind === 'edge' && selected.id === l.id, style: l.kind === 'route' ? { strokeDasharray: '6 5' } : undefined }));

  const add = (kind: 'container' | 'network' | 'external') => {
    const id = newId(kind === 'container' ? 'ctr' : kind === 'network' ? 'nn' : 'ext');
    const count = t.nodes.filter(n => n.kind === kind).length;
    studio.update('designer', tt => {
      const x = 80 + (count % 4) * 220, y = kind === 'network' ? 260 : kind === 'container' ? 40 : 460;
      if (kind === 'container') tt.nodes.push({ id, kind, label: `contenedor-${count + 1}`, interfaces: [], ports: [], x, y });
      else if (kind === 'external') tt.nodes.push({ id, kind, label: 'Internet', address: '1.1.1.1', x, y });
      else { const net = defaultNetwork(driver, `${driver}-${count + 1}`, driver === 'loopback' ? '' : freeSubnet(tt)); tt.networks.push(net); tt.nodes.push({ id, kind: 'network', networkId: net.id, x, y }); }
    });
    setSelected({ kind: 'node', id });
  };

  const onConnect = (c: Connection) => {
    const a = t.nodes.find(n => n.id === c.source), b = t.nodes.find(n => n.id === c.target);
    if (!a || !b || a.id === b.id) return;
    const pair = [a.kind, b.kind].sort().join('+');
    if (pair === 'container+network') { const ctr = a.kind === 'container' ? a : b, net = a.kind === 'network' ? a : b; let r: string | null = null; studio.update('designer', tt => { r = attach(tt, ctr.id, net.id); }); if (!r) notify.warn('Ese contenedor ya está en esa red.'); return; }
    if (pair === 'network+network' || pair === 'external+network') {
      if (t.links.some(l => l.kind === 'route' && [l.source, l.target].sort().join() === [a.id, b.id].sort().join())) return notify.warn('Ya hay una ruta entre esos elementos.');
      studio.update('designer', tt => { tt.links.push({ id: newId('route'), source: a.id, target: b.id, kind: 'route' }); });
      return;
    }
    notify.warn(pair === 'container+container' ? 'Un contenedor no se conecta directamente a otro: conéctalos a una red común.' : 'Un host externo se alcanza a través de una red: conecta la red con el host.');
  };

  const onNodesChange = (changes: NodeChange[]) => {
    for (const ch of changes) {
      if (ch.type === 'position' && ch.position) { const n = t.nodes.find(x => x.id === ch.id); if (n) { n.x = Math.round(ch.position.x); n.y = Math.round(ch.position.y); } }
      if (ch.type === 'dimensions' && ch.dimensions) measured.current.set(ch.id, ch.dimensions);
      if (ch.type === 'select' && ch.selected) setSelected({ kind: 'node', id: ch.id });
    }
    force(x => x + 1);
  };
  const remove = () => {
    if (!selected) return;
    studio.update('designer', tt => { if (selected.kind === 'node') removeNode(tt, selected.id); else detach(tt, selected.id); });
    setSelected(null);
  };

  const save = async (as = false) => {
    let path = studio.path ?? studio.defaultPath();
    if (as) { const p = window.prompt('Guardar como (ruta en el explorador de archivos):', path); if (!p) return; path = p; }
    try { const p = await studio.save(path); notify.ok(`Topología guardada en ${p}`); } catch (e) { notify.error(`No se pudo guardar: ${(e as Error).message}`); }
  };
  const open = async (path: string) => { try { const r = await studio.open(path); setProjects(null); setSelected(null); notify.ok(r.migrated ? `Abierta ${path} (migrada al formato actual; guárdala para conservarlo).` : `Abierta ${path}`); } catch (e) { notify.error((e as Error).message); } };
  const importCni = async () => {
    const f = await pickFile('.json,.conf,.conflist');
    if (!f) return;
    const r = importConfList(f.text);
    if (!r.ok) return notify.error(`No se importó ${f.name}: ${r.errors.join(' · ')}`);
    studio.update('designer', tt => { if (tt.networks.some(n => n.name === r.network.name)) r.network.name += '-importada'; tt.networks.push(r.network); tt.nodes.push({ id: newId('nn'), kind: 'network', networkId: r.network.id, x: 80 + tt.networks.length * 60, y: 260 }); });
    notify.ok(`Red ${r.network.name} importada${r.dropped.length ? ` (no modelados: ${r.dropped.join(', ')})` : ''}.`);
  };
  const exportCni = async () => {
    const nets = selected?.kind === 'node' ? t.networks.filter(n => t.nodes.find(x => x.id === selected.id && x.kind === 'network' && x.networkId === n.id)) : t.networks;
    if (!nets.length) return notify.info('No hay redes que exportar.');
    const done: string[] = [], failed: string[] = [];
    for (const n of nets) {
      const out = exportNetwork(n);
      if (!out.ok) { failed.push(`${n.name}: ${out.errors[0]}`); continue; }
      done.push(await studio.files.write(`${studio.settings.current.projectFolder}/cni/${safeName(n.name)}.conflist`, out.text));
    }
    if (done.length) notify.ok(`Exportado: ${done.join(', ')}`);
    if (failed.length) notify.error(`No se exportó (no valida): ${failed.join(' · ')}`);
  };

  const sel = selected?.kind === 'node' ? t.nodes.find(n => n.id === selected.id) : undefined;
  const selEdge = selected?.kind === 'edge' ? t.links.find(l => l.id === selected.id) : undefined;
  return <div className="cns-designer">
    <div className="cns-toolbar" role="toolbar" aria-label="Proyecto">
      <input className="cns-input cns-input--title" aria-label="Nombre de la topología" value={t.name} onChange={e => studio.update('designer', tt => { tt.name = e.target.value; })} />
      <span className="cns-muted cns-path" title={studio.path ?? ''}>{studio.path ? `${studio.path}${studio.dirty ? ' · sin guardar' : ''}` : 'sin guardar'}</span>
      <button className="cns-btn" onClick={() => { if (!studio.dirty || window.confirm('¿Descartar los cambios sin guardar?')) { studio.replace({ ...t, name: 'Nueva topología', networks: [], nodes: [], links: [], portMappings: [], firewall: { defaultAction: 'allow', rules: [] } }, null, 'new'); setSelected(null); } }}>Nueva</button>
      <button className="cns-btn" onClick={async () => setProjects(await studio.listProjects())}>Abrir…</button>
      <button className="cns-btn cns-btn--primary" onClick={() => void save()}>Guardar</button>
      <button className="cns-btn" onClick={() => void save(true)}>Guardar como…</button>
      <button className="cns-btn" onClick={() => void importCni()}>Importar CNI…</button>
      <button className="cns-btn" onClick={() => void exportCni()} title="Escribe <carpeta>/cni/<red>.conflist (solo las redes que validan)">Exportar CNI</button>
      <button className="cns-btn" onClick={() => download(`${safeName(t.name)}.cnsnet.json`, serialize(t))}>Descargar proyecto</button>
      <button className="cns-btn" onClick={() => void studio.simulate().then(() => notify.ok('Direcciones simuladas con el asignador real de host-local.'), e => notify.error((e as Error).message))}>Simular direcciones</button>
    </div>
    {projects && <div className="cns-popover" role="dialog" aria-label="Abrir topología">
      <strong>Topologías en {studio.settings.current.projectFolder}/</strong>
      {projects.length ? <ul>{projects.map(p => <li key={p}><button className="cns-link" onClick={() => void open(p)}>{p}</button></li>)}</ul> : <p className="cns-muted">No hay archivos *.cnsnet.json todavía.</p>}
      <div className="cns-row"><button className="cns-btn" onClick={async () => { const f = await pickFile('.json'); if (f) { const p = await studio.files.write(`${studio.settings.current.projectFolder}/${safeName(f.name.replace(/\.cnsnet\.json$|\.json$/, ''))}.cnsnet.json`, f.text); await open(p); } }}>Subir desde el equipo…</button><button className="cns-btn cns-btn--ghost" onClick={() => setProjects(null)}>Cerrar</button></div>
    </div>}
    <div className="cns-designer__grid">
      <aside className="cns-palette" aria-label="Componentes">
        <h4 className="cns-subtitle">Componentes</h4>
        <button className="cns-palette__item" onClick={() => add('container')} data-testid="cns-add-container"><span className="cns-palette__art" dangerouslySetInnerHTML={{ __html: containerArt('#2BC9FF', 30) }} />Contenedor</button>
        <div className="cns-palette__net"><select className="cns-input" aria-label="Tipo de red" value={driver} onChange={e => setDriver(e.target.value as NetworkDriver)}>{DRIVERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <button className="cns-palette__item" onClick={() => add('network')} data-testid="cns-add-network"><span className="cns-palette__art" dangerouslySetInnerHTML={{ __html: networkArt(driver, 30) }} />Red</button></div>
        <button className="cns-palette__item" onClick={() => add('external')} data-testid="cns-add-external"><span className="cns-palette__art" dangerouslySetInnerHTML={{ __html: externalArt(24) }} />Host externo</button>
        <div className="cns-legend"><p><span className="cns-legend__line" /> interfaz (contenedor → red)</p><p><span className="cns-legend__line cns-legend__line--dash" /> ruta lógica entre redes</p>
          <p className="cns-muted">Las conexiones son elementos lógicos del diseño: dibujarlas no conecta nada real.</p></div>
      </aside>
      <div className="cns-canvas" data-testid="cns-canvas">
        {!t.nodes.length && <div className="cns-empty cns-empty--canvas"><span dangerouslySetInnerHTML={{ __html: emptyScene(240) }} /><p>Empieza añadiendo una red y dos contenedores; luego arrastra de cada contenedor a la red.</p></div>}
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onNodeDragStop={() => studio.update('move', () => undefined)} onConnect={onConnect}
          onEdgeClick={(_, e) => setSelected({ kind: 'edge', id: e.id })} onPaneClick={() => setSelected(null)} onNodesDelete={ns => studio.update('designer', tt => ns.forEach(n => removeNode(tt, n.id)))}
          onEdgesDelete={es => studio.update('designer', tt => es.forEach(e => detach(tt, e.id)))} deleteKeyCode={['Delete', 'Backspace']} fitView fitViewOptions={{ maxZoom: 1.1, padding: 0.25 }} proOptions={{ hideAttribution: true }} minZoom={0.2} maxZoom={2.5}>
          <Background gap={22} size={1} /><Controls showInteractive={false} /><MiniMap pannable zoomable className="cns-minimap" nodeColor={n => n.type === 'network' ? '#2bc9ff' : n.type === 'container' ? '#3cf2a0' : '#9aa4b2'} />
        </ReactFlow>
      </div>
      <aside className="cns-inspector" aria-label="Inspector de propiedades">
        <h4 className="cns-subtitle">Inspector</h4>
        {!sel && !selEdge && <p className="cns-muted">Selecciona un nodo o una conexión.</p>}
        {sel?.kind === 'network' && (() => { const net = t.networks.find(n => n.id === sel.networkId); return net ? <NetworkInspector studio={studio} net={net} /> : null; })()}
        {sel?.kind === 'container' && <ContainerInspector studio={studio} c={sel} />}
        {sel?.kind === 'external' && <div className="cns-form">
          <Field label="Nombre"><input className="cns-input" value={sel.label} onChange={e => studio.update('designer', tt => { (tt.nodes.find(n => n.id === sel.id) as ExternalNode).label = e.target.value; })} /></Field>
          <Field label="Dirección IP del host"><input className="cns-input" value={sel.address} onChange={e => studio.update('designer', tt => { (tt.nodes.find(n => n.id === sel.id) as ExternalNode).address = e.target.value.trim(); })} /></Field></div>}
        {selEdge && <p>{selEdge.kind === 'route' ? 'Ruta lógica entre redes (el simulador la usa como enrutamiento modelado).' : `Interfaz ${selEdge.ifName} del contenedor en la red.`}</p>}
        {(sel || selEdge) && <button className="cns-btn cns-btn--danger" onClick={remove}>Eliminar</button>}
        <h4 className="cns-subtitle">Validación</h4>
        <ul className="cns-issues" data-testid="cns-designer-findings">{findings.length ? findings.map((f, i) => <li key={i} className={`is-${f.severity}`}><code>{f.id}</code> {f.component}: {f.message}</li>) : <li className="is-ok">Sin problemas en el diseño.</li>}</ul>
      </aside>
    </div>
  </div>;
}

export function DesignerRoot({ studio }: { studio: Studio }) { return <ReactFlowProvider><Designer studio={studio} /></ReactFlowProvider>; }
