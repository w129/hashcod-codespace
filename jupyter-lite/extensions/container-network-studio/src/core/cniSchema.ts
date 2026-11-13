// What each CNI plugin of github.com/containernetworking/plugins v1.9.0 actually reads from its configuration, transcribed from
// the plugins' Go structs (NetConf / PluginConf / TuningConf …) and their loadConf checks. Nothing here is invented: a field that
// is not listed is ignored by the plugin (Go's json.Unmarshal drops unknown keys), which the validator reports as a warning; a
// wrong JSON type makes the real plugin fail to parse, which is an error. `source` points to the file each rule comes from.
export type FieldType = 'string' | 'boolean' | 'integer' | 'object' | 'array' | 'map';
export interface FieldSpec { type: FieldType; enum?: string[]; min?: number; max?: number; doc: string; }
export type PluginRole = 'interface' | 'chained' | 'ipam';
export interface PluginSpec { type: string; role: PluginRole; source: string; fields: Record<string, FieldSpec>; requires?: string[]; doc: string; }

export const PLUGINS_VERSION = 'containernetworking/plugins v1.9.0';

/** types.NetConf: read by every plugin (cni/pkg/types/types.go). */
export const COMMON: Record<string, FieldSpec> = {
  cniVersion: { type: 'string', doc: 'Versión de la especificación CNI.' },
  name: { type: 'string', doc: 'Nombre de la red.' },
  type: { type: 'string', doc: 'Binario del plugin.' },
  capabilities: { type: 'map', doc: 'Capacidades que el runtime puede rellenar en runtimeConfig.' },
  ipam: { type: 'object', doc: 'Plugin IPAM delegado.' },
  dns: { type: 'object', doc: 'DNS para el contenedor (nameservers, domain, search, options).' },
  args: { type: 'object', doc: 'Argumentos adicionales (CNI_ARGS / args.cni).' },
  runtimeConfig: { type: 'object', doc: 'Valores que inyecta el runtime según capabilities.' },
  prevResult: { type: 'object', doc: 'Resultado del plugin anterior (lo pone el runtime en cadenas).' },
};

const mtu: FieldSpec = { type: 'integer', min: 0, max: 65535, doc: 'MTU de la interfaz (0 = la del sistema).' };
const masqBackend: FieldSpec = { type: 'string', enum: ['iptables', 'nftables'], doc: 'Backend de ipMasq.' };

export const PLUGINS: Record<string, PluginSpec> = {
  bridge: { type: 'bridge', role: 'interface', source: 'plugins/main/bridge/bridge.go', doc: 'Puente Linux con un par veth por contenedor.', fields: {
    bridge: { type: 'string', doc: 'Nombre del puente (por defecto cni0).' }, isGateway: { type: 'boolean', doc: 'Asigna la IP de gateway al puente.' },
    isDefaultGateway: { type: 'boolean', doc: 'Ruta por defecto vía el puente (implica isGateway).' }, forceAddress: { type: 'boolean', doc: 'Reemplaza la IP previa del puente.' },
    ipMasq: { type: 'boolean', doc: 'NAT de salida para la subred.' }, ipMasqBackend: masqBackend, mtu, hairpinMode: { type: 'boolean', doc: 'Hairpin en el puerto del puente.' },
    promiscMode: { type: 'boolean', doc: 'Modo promiscuo del puente.' }, vlan: { type: 'integer', min: 0, max: 4094, doc: 'VLAN del puerto (0–4094).' },
    vlanTrunk: { type: 'array', doc: 'Troncales VLAN: [{id} | {minID, maxID}].' }, preserveDefaultVlan: { type: 'boolean', doc: 'Conserva la VLAN 1 por defecto.' },
    macspoofchk: { type: 'boolean', doc: 'Bloquea MAC suplantadas.' }, enabledad: { type: 'boolean', doc: 'Detección de direcciones duplicadas IPv6.' },
    disableContainerInterface: { type: 'boolean', doc: 'No configura la interfaz del contenedor.' }, portIsolation: { type: 'boolean', doc: 'Aísla los puertos del puente entre sí.' } } },
  macvlan: { type: 'macvlan', role: 'interface', source: 'plugins/main/macvlan/macvlan.go', doc: 'Subinterfaz MACVLAN sobre una interfaz del host.', fields: {
    master: { type: 'string', doc: 'Interfaz del host (por defecto, la de la ruta por defecto).' }, mode: { type: 'string', enum: ['', 'bridge', 'private', 'vepa', 'passthru'], doc: 'Modo MACVLAN.' },
    mtu, mac: { type: 'string', doc: 'MAC fija.' }, linkInContainer: { type: 'boolean', doc: 'master está dentro del contenedor.' }, bcqueuelen: { type: 'integer', min: 0, doc: 'Cola de broadcast.' } } },
  ipvlan: { type: 'ipvlan', role: 'interface', source: 'plugins/main/ipvlan/ipvlan.go', doc: 'Subinterfaz IPvLAN (misma MAC que master).', fields: {
    master: { type: 'string', doc: 'Interfaz del host.' }, mode: { type: 'string', enum: ['', 'l2', 'l3', 'l3s'], doc: 'Modo IPvLAN.' }, mtu,
    linkInContainer: { type: 'boolean', doc: 'master está dentro del contenedor.' } } },
  ptp: { type: 'ptp', role: 'interface', source: 'plugins/main/ptp/ptp.go', doc: 'Par veth punto a punto con rutas por host.', fields: { ipMasq: { type: 'boolean', doc: 'NAT de salida.' }, ipMasqBackend: masqBackend, mtu } },
  vlan: { type: 'vlan', role: 'interface', source: 'plugins/main/vlan/vlan.go', doc: 'Interfaz VLAN 802.1Q sobre master.', requires: ['master'], fields: {
    master: { type: 'string', doc: 'Interfaz del host (obligatoria).' }, vlanId: { type: 'integer', min: 0, max: 4095, doc: 'ID de VLAN (0–4095).' }, mtu, linkInContainer: { type: 'boolean', doc: 'master está dentro del contenedor.' } } },
  'host-device': { type: 'host-device', role: 'interface', source: 'plugins/main/host-device/host-device.go', doc: 'Mueve un dispositivo del host al contenedor.', fields: {
    device: { type: 'string', doc: 'Nombre del dispositivo.' }, hwaddr: { type: 'string', doc: 'MAC del dispositivo.' }, kernelpath: { type: 'string', doc: 'Ruta /sys/devices/… del dispositivo.' },
    pciBusID: { type: 'string', doc: 'Dirección PCI.' }, useInterfaceNetwork: { type: 'boolean', doc: 'Usa la red ya configurada en la interfaz.' } } },
  dummy: { type: 'dummy', role: 'interface', source: 'plugins/main/dummy/dummy.go', doc: 'Interfaz dummy (necesita IPAM).', requires: ['ipam'], fields: {} },
  loopback: { type: 'loopback', role: 'interface', source: 'plugins/main/loopback/loopback.go', doc: 'Levanta la interfaz lo del contenedor.', fields: {} },
  portmap: { type: 'portmap', role: 'chained', source: 'plugins/meta/portmap/main.go', doc: 'Publica puertos del host hacia el contenedor (runtimeConfig.portMappings).', fields: {
    backend: { type: 'string', enum: ['iptables', 'nftables'], doc: 'Backend de reglas.' }, snat: { type: 'boolean', doc: 'SNAT para tráfico hairpin.' },
    conditionsV4: { type: 'array', doc: 'Condiciones iptables extra IPv4.' }, conditionsV6: { type: 'array', doc: 'Condiciones iptables extra IPv6.' },
    masqAll: { type: 'boolean', doc: 'Enmascara todo el tráfico publicado.' }, markMasqBit: { type: 'integer', min: 0, max: 31, doc: 'Bit de marca (0–31).' },
    externalSetMarkChain: { type: 'string', doc: 'Cadena externa de marcado (excluye markMasqBit).' } } },
  firewall: { type: 'firewall', role: 'chained', source: 'plugins/meta/firewall/firewall.go', doc: 'Permite el tráfico del contenedor en iptables o firewalld.', fields: {
    backend: { type: 'string', enum: ['iptables', 'firewalld'], doc: 'Backend (por defecto iptables).' }, iptablesAdminChainName: { type: 'string', doc: 'Cadena de administración iptables.' },
    firewalldZone: { type: 'string', doc: 'Zona firewalld.' }, ingressPolicy: { type: 'string', enum: ['', 'open', 'same-bridge', 'isolated'], doc: 'Política de entrada.' } } },
  bandwidth: { type: 'bandwidth', role: 'chained', source: 'plugins/meta/bandwidth/main.go', doc: 'Limita el tráfico con tbf (bits por segundo).', fields: {
    ingressRate: { type: 'integer', min: 0, doc: 'bps de entrada.' }, ingressBurst: { type: 'integer', min: 0, max: 34359738368, doc: 'Ráfaga de entrada en bits (≤ 4 GB).' },
    egressRate: { type: 'integer', min: 0, doc: 'bps de salida.' }, egressBurst: { type: 'integer', min: 0, max: 34359738368, doc: 'Ráfaga de salida en bits (≤ 4 GB).' } } },
  sbr: { type: 'sbr', role: 'chained', source: 'plugins/meta/sbr/main.go', doc: 'Rutas según la dirección de origen (tabla propia).', fields: {
    table: { type: 'integer', min: 0, doc: 'Tabla de rutas inicial.' }, gateways: { type: 'array', doc: 'Gateways estáticos (uno IPv4, uno IPv6).' }, addSourceHints: { type: 'boolean', doc: 'Añade pistas de origen.' } } },
  tuning: { type: 'tuning', role: 'chained', source: 'plugins/meta/tuning/tuning.go', doc: 'Ajusta sysctl y parámetros de la interfaz.', fields: {
    sysctl: { type: 'map', doc: 'sysctl de net.* (solo las permitidas).' }, mac: { type: 'string', doc: 'Nueva MAC.' }, promisc: { type: 'boolean', doc: 'Modo promiscuo.' }, mtu,
    txQLen: { type: 'integer', min: 0, doc: 'Longitud de cola de transmisión.' }, allmulti: { type: 'boolean', doc: 'Todo multicast.' }, dataDir: { type: 'string', doc: 'Directorio de estado.' } } },
};

export const IPAM: Record<string, PluginSpec> = {
  'host-local': { type: 'host-local', role: 'ipam', source: 'plugins/ipam/host-local/backend/allocator/config.go', doc: 'Asigna direcciones de rangos y las guarda en disco.', fields: {
    ranges: { type: 'array', doc: 'Conjuntos de rangos: [[{subnet, rangeStart, rangeEnd, gateway}]].' }, subnet: { type: 'string', doc: 'Rango único (forma antigua).' },
    rangeStart: { type: 'string', doc: 'Inicio (forma antigua).' }, rangeEnd: { type: 'string', doc: 'Fin (forma antigua).' }, gateway: { type: 'string', doc: 'Gateway (forma antigua).' },
    routes: { type: 'array', doc: 'Rutas [{dst, gw}].' }, dataDir: { type: 'string', doc: 'Directorio de reservas (por defecto /var/lib/cni/networks).' }, resolvConf: { type: 'string', doc: 'resolv.conf para DNS.' } } },
  static: { type: 'static', role: 'ipam', source: 'plugins/ipam/static/main.go', doc: 'Direcciones fijas.', fields: {
    addresses: { type: 'array', doc: 'Direcciones [{address (CIDR), gateway}].' }, routes: { type: 'array', doc: 'Rutas [{dst, gw}].' }, dns: { type: 'object', doc: 'DNS.' } } },
  dhcp: { type: 'dhcp', role: 'ipam', source: 'plugins/ipam/dhcp/main.go', doc: 'Pide la dirección a un servidor DHCP mediante el daemon cni-dhcp.', fields: {
    daemonSocketPath: { type: 'string', doc: 'Socket del daemon dhcp.' }, request: { type: 'array', doc: 'Opciones a pedir.' }, provide: { type: 'array', doc: 'Opciones a enviar.' }, priority: { type: 'integer', doc: 'Prioridad.' } } },
};

/** Fields of the network list (cni/pkg/types: NetConfList) and the version that introduced them. */
export const LIST_FIELDS: Record<string, { type: FieldType; since: string; doc: string }> = {
  cniVersion: { type: 'string', since: '0.1.0', doc: 'Versión de la especificación.' },
  name: { type: 'string', since: '0.1.0', doc: 'Nombre de la red.' },
  plugins: { type: 'array', since: '0.3.0', doc: 'Plugins en cadena (listas desde 0.3.0).' },
  disableCheck: { type: 'boolean', since: '0.4.0', doc: 'Desactiva CHECK (verbo de 0.4.0).' },
  disableGC: { type: 'boolean', since: '1.1.0', doc: 'Desactiva GC (verbo de 1.1.0).' },
  cniVersions: { type: 'array', since: '1.1.0', doc: 'Versiones admitidas por la lista (1.1.0).' },
};

export function versionAtLeast(v: string, min: string): boolean {
  const a = v.split('.').map(Number), b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return true;
}
