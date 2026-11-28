// Centro de información del menú «Inicio»: todo lo esencial de la plataforma en una ventana con secciones (Inicio rápido, Mi
// cuenta, Estado, Herramientas, Archivos, Comandos, Atajos, Seguridad, Ayuda). Datos reales de la sesión: /api/platform-period,
// /api/platform-auth, el consumo RaaS y el resumen de Files que publica el bundle central (window.HashcodFilesSummary).
// Componentes: StatusIndicator, Kbd y Stepper de jalco-ui (ui.justinlevine.me, MIT; ./jalco-ui.jsx); disposición de diálogo con
// navegación lateral y tarjetas suaves según los patrones de Watermelon UI / Beautiful UI, con los colores de la pantalla de inicio.
import React from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Rocket01Icon, UserCircleIcon, Activity01Icon, DashboardSquare01Icon, Folder01Icon, CommandLineIcon, KeyboardIcon,
  Shield01Icon, HelpCircleIcon, Cancel01Icon, Search01Icon, RefreshIcon, Copy01Icon, ArrowRight01Icon,
} from '@hugeicons/core-free-icons';
import { COMMANDS, TOOL_TARGETS, COMMAND_EXAMPLES } from '../center-empty-state-build/hashcod-command-catalog.js';
import { StatusIndicator, Kbd, Stepper, StepperItem } from './jalco-ui';
import { fetchRaasSummary } from './lib/platform-raas';
import './info-center.css';

export const INFO_SECTIONS = [
  { value: 'info-start', label: 'Inicio rápido', icon: Rocket01Icon, title: 'Empieza en 5 pasos' },
  { value: 'info-account', label: 'Mi cuenta', icon: UserCircleIcon, title: 'Tu cuenta y tu plan' },
  { value: 'info-status', label: 'Estado', icon: Activity01Icon, title: 'Estado de la plataforma' },
  { value: 'info-tools', label: 'Herramientas', icon: DashboardSquare01Icon, title: 'Todas las herramientas' },
  { value: 'info-files', label: 'Archivos', icon: Folder01Icon, title: 'Tus archivos' },
  { value: 'info-commands', label: 'Comandos', icon: CommandLineIcon, title: 'Hashcod Command' },
  { value: 'info-keys', label: 'Atajos', icon: KeyboardIcon, title: 'Atajos de teclado' },
  { value: 'info-security', label: 'Seguridad', icon: Shield01Icon, title: 'Seguridad y privacidad' },
  { value: 'info-help', label: 'Ayuda', icon: HelpCircleIcon, title: 'Preguntas frecuentes y contacto' },
];
export const isInfoSection = value => INFO_SECTIONS.some(section => section.value === value);

const Icon = ({ icon, size = 16 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.7} aria-hidden="true" />;

// ——— acciones sobre la página (los botones reales de la plataforma; si no están, se dice) ———
const visible = node => node instanceof HTMLElement && !node.disabled && node.getClientRects().length > 0;
function clickTarget(find) {
  const node = typeof find === 'string' ? document.querySelector(find) : find();
  if (!visible(node)) return false;
  node.click(); return true;
}
const byText = text => () => [...document.querySelectorAll('button, a')].find(node => node.textContent.trim().startsWith(text) && visible(node)) || null;
function openTool(tool) {
  if (tool.slot) return clickTarget(`button[data-slot="${tool.slot}"]`);
  window.dispatchEvent(new CustomEvent(tool.event)); return true;
}
function runCommand(source) {
  if (!clickTarget('#d5CenterEmptyStateAction')) return false;
  // La consola escucha este evento al montarse (HashcodCommandPane); se espera un fotograma a que abra.
  window.setTimeout(() => window.dispatchEvent(new CustomEvent('hashcod:command-run', { detail: { source } })), 250);
  return true;
}

// ——— datos ———
async function getJson(url) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } });
  const data = await response.json().catch(() => null);
  return { ok: response.ok && data?.ok !== false, status: response.status, data };
}
function useAccount(open) {
  const [state, setState] = React.useState({ loading: true });
  React.useEffect(() => {
    if (!open) return undefined;
    let live = true;
    Promise.all([getJson('/api/platform-period').catch(() => null), getJson('/api/platform-auth?action=session').catch(() => null), fetchRaasSummary().catch(() => null)])
      .then(([period, auth, raas]) => {
        if (!live) return;
        const p = period?.ok ? period.data : null, a = auth?.ok ? auth.data : null;
        const now = Number.isFinite(p?.serverNow) ? p.serverNow : Date.now() / 1000, sub = p?.subscription || {};
        const pro = sub.tier === 'pro' && Number.isFinite(sub.expiresAt) && sub.expiresAt > now;
        const guest = !pro && (sub.guest?.active === true || a?.guest?.active === true);
        const trial = !pro && !guest && sub.trial?.active === true;
        setState({ loading: false, failed: !p, signedIn: a?.signedIn === true, email: typeof a?.email === 'string' ? a.email : '',
          plan: pro ? 'pro' : guest ? 'guest' : trial ? 'trial' : 'free', proUntil: pro ? sub.expiresAt : 0,
          guestUntil: guest && Number.isFinite(a?.guest?.expiresAt) ? a.guest.expiresAt : 0,
          addons: Array.isArray(p?.addons) ? p.addons.filter(item => typeof item === 'string').slice(0, 20) : [], raas });
      });
    return () => { live = false; };
  }, [open]);
  return state;
}
function useFilesSummary() {
  const [summary, setSummary] = React.useState(() => window.HashcodFilesSummary || null);
  React.useEffect(() => {
    const update = event => setSummary(event.detail || null);
    window.addEventListener('hashcod:files-summary', update);
    return () => window.removeEventListener('hashcod:files-summary', update);
  }, []);
  return summary;
}
const doneTour = () => { try { return localStorage.getItem('hashcod-manual-tour-v1') === '1'; } catch { return false; } };

// ——— formato ———
const date = seconds => seconds ? new Date(seconds * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
const daysLeft = seconds => Math.max(0, Math.ceil((seconds * 1000 - Date.now()) / 86400000));
function bytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB']; let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString('es', { maximumFractionDigits: v < 10 && i ? 1 : 0 })} ${units[i]}`;
}
function maskEmail(email) {
  const [user, domain] = email.split('@');
  return domain ? `${user.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, user.length - 1)))}@${domain}` : '';
}
const PLAN = { pro: ['Hashcod Pro', 'subscription'], trial: ['Mes de prueba', 'trial'], guest: ['Invitado', 'guest'], free: ['Gratis', 'free'] };

function Notice({ children }) { return <p className="ic-notice" role="status">{children}</p>; }
function ActionButton({ onAction, children, primary = false, label }) {
  const [failed, setFailed] = React.useState(false);
  return <span className="ic-action-wrap">
    <button type="button" className={`ic-button${primary ? ' ic-button--primary' : ''}`} aria-label={label} onClick={() => setFailed(onAction() === false)}>{children}</button>
    {failed && <small className="ic-action-note" role="status">No está disponible en esta pantalla. Ábrelo desde la página principal.</small>}
  </span>;
}

// ——— secciones ———
function StartSection({ account, files, onClose }) {
  const go = action => () => { const ok = action(); if (ok !== false) onClose(); return ok; };
  const plan = account.plan && account.plan !== 'free';
  return <Stepper>
    <StepperItem status="completed" title="Entra y acepta los términos" description="Ya estás dentro de Hashcod Codespace. La plataforma no funciona con VPN, proxy ni Tor." />
    <StepperItem status={plan ? 'completed' : 'active'} title="Activa tu plan" description={plan ? `Tienes ${PLAN[account.plan][0]}.` : 'Hashcod Pro desbloquea Hashcod Cloud, los proyectos alojados, más servidores y más.'}>
      {!plan && <ActionButton onAction={go(() => clickTarget(byText('Ver planes de Hashcod Pro')))}>Ver planes</ActionButton>}
    </StepperItem>
    <StepperItem status={files?.count ? 'completed' : plan ? 'active' : 'default'} title="Sube tu primer archivo" description={files?.count ? `Tienes ${files.count} ${files.count === 1 ? 'archivo' : 'archivos'} en Files.` : 'Arrástralo al almacén Files: cada archivo queda protegido con su propio código de acceso.'}>
      {!files?.count && <ActionButton onAction={go(() => clickTarget('#d5FileVaultTrigger'))}>Abrir Files</ActionButton>}
    </StepperItem>
    <StepperItem status="default" title="Léelo con Hashcod Command" description="Cada archivo crea su comando hashcod ver: ábrelo como texto en la consola, sin descargarlo.">
      <ActionButton onAction={go(() => clickTarget('#d5CenterEmptyStateAction'))}>Abrir Hashcod Command</ActionButton>
    </StepperItem>
    <StepperItem status={doneTour() ? 'completed' : 'default'} title="Haz el tour guiado" description="Unos 3 minutos que señalan cada área de la pantalla. También está el manual en PDF.">
      <ActionButton onAction={go(() => clickTarget('#d5ManualTrigger'))}>{doneTour() ? 'Repetir el tour' : 'Abrir el manual'}</ActionButton>
    </StepperItem>
  </Stepper>;
}

function AccountSection({ account }) {
  if (account.loading) return <div className="ic-skeleton" aria-busy="true" aria-label="Cargando tu cuenta"><span /><span /><span /></div>;
  if (account.failed) return <Notice>No se pudo leer el estado de tu cuenta. Comprueba tu conexión y vuelve a abrir esta sección.</Notice>;
  const [planLabel, planVariant] = PLAN[account.plan];
  const rows = [
    ['Sesión', account.signedIn ? 'Iniciada' : 'Sin iniciar'],
    ...(account.email ? [['Correo', maskEmail(account.email)]] : []),
    ['Plan', <span className={`bm-badge bm-badge--${planVariant}`}>{planLabel}</span>],
    ...(account.proUntil ? [['Pro vence', `${date(account.proUntil)} · quedan ${daysLeft(account.proUntil)} días`]] : []),
    ...(account.guestUntil ? [['Invitación vence', `${date(account.guestUntil)} · quedan ${daysLeft(account.guestUntil)} días`]] : []),
    ...(account.plan === 'trial' ? [['Prueba', 'Activa: el Toolbook está abierto durante tu mes gratis.']] : []),
    ['Complementos', account.addons.length ? account.addons.join(', ') : 'Ninguno asignado'],
  ];
  return <>
    <dl className="ic-dl">{rows.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    {account.raas && account.raas.items?.length > 0 && <div className="ic-card">
      <p className="ic-eyebrow">Consumo RaaS · {account.raas.month}</p>
      <ul className="ic-list">{account.raas.items.map(item => <li key={item.key}><span>{item.label}</span><span>{item.count} × US${Number(item.price ?? account.raas.rate ?? 0).toFixed(2)}</span></li>)}</ul>
      <p className="ic-total"><span>Total del mes</span><strong>US${account.raas.totalUsd.toFixed(2)}</strong></p>
    </div>}
    {account.plan === 'pro' && <p className="ic-muted">Como cuenta Pro puedes invitar a un amigo 5 días con el botón «Invitar» debajo del calendario.</p>}
  </>;
}

const CHECKS = [
  { id: 'platform', label: 'Plataforma', url: '/api/platform-period' },
  { id: 'account', label: 'Cuentas', url: '/api/platform-auth?action=session' },
  { id: 'files', label: 'Archivos (Files)', url: () => document.body.dataset.hashcodSharedWorkspace === '1' ? '/api/hashcod-shared-files?action=list' : '/api/hashcod-file-vault?action=list', session: true },
  { id: 'minired', label: 'Minired', url: '/api/minired/status', session: true },
  { id: 'inbox', label: 'Buzón', url: '/api/inbox', session: true },
];
function StatusSection({ open }) {
  const [results, setResults] = React.useState({}), [checkedAt, setCheckedAt] = React.useState(null), [busy, setBusy] = React.useState(false);
  const [online, setOnline] = React.useState(() => navigator.onLine !== false);
  const run = React.useCallback(async () => {
    setBusy(true); setResults({});
    const entries = await Promise.all(CHECKS.map(async check => {
      const start = performance.now();
      try {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
        const url = typeof check.url === 'function' ? check.url() : check.url;
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } });
        clearTimeout(timer); await response.body?.cancel().catch(() => {});
        const ms = Math.round(performance.now() - start);
        // 401/402/403 en un servicio de cuenta: responde, pero tu sesión o tu plan no lo incluyen.
        const status = response.ok ? (ms > 2500 ? 'degraded' : 'operational') : [401, 402, 403].includes(response.status) && check.session ? 'maintenance' : response.status >= 500 ? 'major-outage' : 'partial-outage';
        return [check.id, { status, ms, code: response.status }];
      } catch { return [check.id, { status: 'major-outage', ms: null }]; }
    }));
    setResults(Object.fromEntries(entries)); setCheckedAt(new Date()); setBusy(false);
  }, []);
  React.useEffect(() => { if (open) void run(); }, [open, run]);
  React.useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  const values = Object.values(results), down = values.filter(item => ['major-outage', 'partial-outage'].includes(item.status)).length;
  const overall = !online ? 'major-outage' : busy || values.length < CHECKS.length ? 'unknown' : down ? (down === values.length ? 'major-outage' : 'partial-outage') : values.some(item => item.status === 'degraded') ? 'degraded' : 'operational';
  const overallLabel = { operational: 'Todo funciona', degraded: 'Funciona, pero lento', 'partial-outage': 'Algún servicio falla', 'major-outage': online ? 'Sin servicio' : 'Sin conexión a internet', unknown: 'Comprobando…' }[overall];
  return <>
    <div className="ic-status-head"><StatusIndicator status={overall} label={overallLabel} size="lg" />
      <button type="button" className="ic-button" onClick={run} disabled={busy}><Icon icon={RefreshIcon} size={14} />{busy ? 'Comprobando…' : 'Comprobar de nuevo'}</button></div>
    <ul className="ic-status-list">{CHECKS.map(check => {
      const result = results[check.id];
      const label = result?.status === 'maintenance' ? (result.code === 401 ? 'Inicia sesión' : 'No incluido en tu plan') : undefined;
      return <li key={check.id}><span>{check.label}</span><span className="ic-status-ms">{result?.ms != null ? `${result.ms} ms` : ''}</span><StatusIndicator status={result?.status || 'unknown'} label={label} size="sm" /></li>;
    })}</ul>
    <p className="ic-muted">{checkedAt ? `Comprobado a las ${checkedAt.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} desde tu navegador.` : 'Se comprueba cada servicio desde tu navegador, sin cambiar nada.'}</p>
  </>;
}

const PLATFORM_TOOLS = [
  { id: 'files', label: 'Files', text: 'El almacén de tus archivos de trabajo; cada uno se abre con su propio código de acceso.', target: '#d5FileVaultTrigger' },
  { id: 'command', label: 'Hashcod Command', text: 'La terminal propia: abre herramientas, consulta datos y lee tus archivos con hashcod ver.', target: '#d5CenterEmptyStateAction' },
  { id: 'pdf', label: 'Analizar PDF', text: 'Saca el texto, las tablas y la estructura de un PDF y publícalo en Files.', target: '#d5PdfExtractTrigger' },
  { id: 'forms', label: 'Formularios PSOT', text: '100 formularios PDF rellenables por categorías.', target: '#d5FormsTrigger' },
  { id: 'seal', label: 'Constancias de autoría', text: 'Certificados firmados y con sello de tiempo de tus obras; solo se envía la huella SHA-512.', target: '#d5SealTrigger' },
  { id: 'cloudroom', label: 'Cloudroom', text: 'Varios agentes de IA trabajando juntos en la misma carpeta; lo que crean va a Files.', target: '#d5CloudroomTrigger' },
  { id: 'jupyter', label: 'Jupyter', text: 'Cuadernos de Python en tu navegador (JupyterLab con Pyodide); el código corre en tu equipo.', target: '#d5JupyterTrigger' },
  { id: 'ubuntu', label: 'Ubuntu Server', text: 'Una máquina virtual Ubuntu 24.04 en tu propio equipo, con Multipass y tu permiso.', target: '#d5UbuntuTrigger' },
  { id: 'mail', label: 'Correo (Mailflare)', text: 'Tu dirección @hashcodcodespace.dev y tu bandeja.', target: '#d5MailflareTrigger' },
  { id: 'sherlock', label: 'Sherlock', text: 'Busca un nombre de usuario en más de 400 redes sociales.', target: '#d5SherlockTrigger' },
  { id: 'cloud-services', label: 'Hashcod Cloud Services', text: 'Servicios emulados compatibles con AWS, Azure y Google Cloud; los activa el administrador.', target: '#d5CloudServicesTrigger' },
  { id: 'manual', label: 'Manual y tour', text: 'El manual completo, el tour guiado y el PDF para descargar.', target: '#d5ManualTrigger' },
];
const BROWSER_ONLY = new Set(['bash', 'opencode', 'ocr', 'craft', 'drawdb', 'empaquetador']);
function ToolsSection({ onClose }) {
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLocaleLowerCase('es');
  const match = item => !q || `${item.label} ${item.text || ''}`.toLocaleLowerCase('es').includes(q);
  const platform = PLATFORM_TOOLS.filter(match);
  const toolbook = TOOL_TARGETS.filter(match);
  const open = action => () => { const ok = action(); if (ok !== false) onClose(); return ok; };
  return <>
    <label className="ic-search"><Icon icon={Search01Icon} size={15} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar una herramienta" aria-label="Buscar una herramienta" maxLength={60} /></label>
    {platform.length > 0 && <><p className="ic-eyebrow">En la pantalla principal</p>
      <ul className="ic-tools">{platform.map(tool => <li key={tool.id} className="ic-tool"><div><strong>{tool.label}</strong><p>{tool.text}</p></div>
        <ActionButton label={`Abrir ${tool.label}`} onAction={open(() => clickTarget(tool.target))}>Abrir<Icon icon={ArrowRight01Icon} size={13} /></ActionButton></li>)}</ul></>}
    {toolbook.length > 0 && <><p className="ic-eyebrow">Toolbook · {TOOL_TARGETS.length} herramientas</p>
      <ul className="ic-tools ic-tools--grid">{toolbook.map(tool => <li key={tool.id} className="ic-tool"><div><strong>{tool.label}</strong>
        <p>{BROWSER_ONLY.has(tool.id) ? 'Trabaja solo en tu navegador.' : tool.slot ? 'Se abre en el Toolbook con los permisos de tu plan.' : 'Se abre en su propia ventana.'}</p>
        <code>hashcod abrir "{tool.id}"</code></div>
        <ActionButton label={`Abrir ${tool.label}`} onAction={open(() => openTool(tool))}>Abrir<Icon icon={ArrowRight01Icon} size={13} /></ActionButton></li>)}</ul></>}
    {!platform.length && !toolbook.length && <p className="ic-empty">No hay herramientas con ese nombre.</p>}
  </>;
}

function FilesSection({ files, onClose }) {
  const go = action => () => { const ok = action(); if (ok !== false) onClose(); return ok; };
  return <>
    <div className="ic-stats">
      <div className="ic-stat"><span>Archivos</span><strong>{files ? files.count.toLocaleString('es') : '—'}</strong></div>
      <div className="ic-stat"><span>Espacio usado</span><strong>{files ? bytes(files.bytes) : '—'}</strong></div>
      <div className="ic-stat"><span>Último subido</span><strong title={files?.latest?.name || ''}>{files?.latest ? files.latest.name : '—'}</strong></div>
    </div>
    {!files && <p className="ic-muted">Files se está cargando en la página principal.</p>}
    <ul className="ic-bullets">
      <li><b>Files</b>: tus archivos de trabajo. Cada uno se abre, se descarga o se borra con su propio código de acceso.</li>
      <li><b>Hashcod Command</b>: cada archivo crea su ficha con <code>hashcod ver "archivo"</code> para leerlo como texto sin descargarlo, con su revisión de seguridad.</li>
      <li><b>Hashcod Cloud</b>: lo que subes ahí no se borra nunca (hasta 500 MB por archivo, con Pro).</li>
      <li><b>Enviar archivos</b>: de un dispositivo a otro con un código como K7Q-4MP; los paquetes duran 24 horas.</li>
    </ul>
    <div className="ic-actions">
      <ActionButton primary onAction={go(() => clickTarget('#d5FileVaultTrigger'))}>Abrir Files</ActionButton>
      <ActionButton onAction={go(() => clickTarget('#d5CenterEmptyStateAction'))}>Ver fichas en Hashcod Command</ActionButton>
    </div>
  </>;
}

function CommandsSection({ onClose }) {
  const [copied, setCopied] = React.useState('');
  async function copy(value) { try { await navigator.clipboard.writeText(value); setCopied(value); setTimeout(() => setCopied(''), 1500); } catch { /* sin permiso */ } }
  return <>
    <p className="ic-muted">La terminal propia de la plataforma. Escribe un comando y pulsa <Kbd size="sm">Enter</Kbd>; nada de esto ejecuta código en tu equipo.</p>
    <ul className="ic-commands">{COMMANDS.map((command, index) => {
      const example = COMMAND_EXAMPLES[index], simple = !/\n/.test(example) && !/^\s*(?:con\.dat|st-net)/.test(example);
      return <li key={command.id}>
        <div className="ic-command-line"><span aria-hidden="true">$</span><code>{command.syntax.split('\n')[0]}</code>
          <button type="button" className="ic-icon-button" aria-label={`Copiar ${command.syntax.split('\n')[0]}`} onClick={() => copy(example)}><Icon icon={Copy01Icon} size={13} /></button></div>
        <p>{command.description}{copied === example && <span className="ic-copied" role="status"> · Copiado</span>}</p>
        {simple && <button type="button" className="ic-link" onClick={() => { if (runCommand(example)) onClose(); }}>Probar «{example}»</button>}
      </li>;
    })}</ul>
  </>;
}

const SHORTCUTS = [
  [['Esc'], 'Cierra la ventana o herramienta abierta.'],
  [['Enter'], 'Hashcod Command: ejecuta un comando completo.'],
  [['Tab'], 'Hashcod Command: completa el comando sugerido.'],
  [['Ctrl', 'Enter'], 'Hashcod Command: ejecuta o prepara con.dat / st-net (⌘ + Enter en Mac).'],
  [['↑', '↓'], 'Hashcod Command: recupera comandos anteriores.', '/'],
  [['Ctrl', 'Alt', 'P'], 'Pausa o reanuda la conexión de Control IA.'],
  [['F2'], 'Activa el ratón cuando usas el puntero de la pantalla.'],
  [['Ctrl', 'H'], 'Abre o cierra el Shogi (将棋) con tu partida guardada.'],
  [['←', '→'], 'Tour guiado: paso anterior o siguiente.', '/'],
];
function KeysSection({ onClose }) {
  // En móvil no hay Ctrl + H: el botón abre el Shogi igual (shogi/ShogiGate.jsx expone window.HashcodShogi).
  const playShogi = () => { onClose(); setTimeout(() => window.HashcodShogi?.open(), 0); };
  return <>{window.HashcodShogi && <button type="button" className="ic-button ic-button--primary" onClick={playShogi}>Jugar Shogi (将棋)</button>}<ul className="ic-keys">{SHORTCUTS.map(([keys, text, joiner = '+']) => <li key={text}><span className="ic-keys-combo">{keys.map((key, i) => <React.Fragment key={key}>{i > 0 && <span aria-hidden="true">{joiner}</span>}<Kbd>{key}</Kbd></React.Fragment>)}</span><span>{text}</span></li>)}</ul></>;
}

function SecuritySection() {
  return <>
    <ul className="ic-checks">
      <li><b>Un código por archivo.</b> Cada archivo de Files se abre, se descarga o se borra solo con su propio código de acceso.</li>
      <li><b>Leer sin descargar.</b> <code>hashcod ver</code> convierte el archivo a texto y no lo guarda: ni en disco, ni en la base de datos, ni en registros.</li>
      <li><b>Revisión sin ejecutar.</b> Al leer un archivo ves su huella SHA-256 y si es un programa disfrazado o un script que descarga o cambia cosas. VirusTotal recibe solo la huella.</li>
      <li><b>Constancias con huella.</b> Para registrar una obra solo se envía su huella SHA-512; el archivo no se sube.</li>
      <li><b>La IA pide permiso.</b> En Hashcod Command la IA solo lee tu código si marcas «Permitir que la IA lea el código».</li>
      <li><b>Conexiones cifradas.</b> La plataforma funciona solo por HTTPS y no admite VPN, proxy ni Tor.</li>
    </ul>
    <div className="ic-actions"><a className="ic-button" href="/privacy" target="_blank" rel="noopener">Política de privacidad</a><a className="ic-button" href="/denunciar" target="_blank" rel="noopener">Denunciar contenido</a></div>
  </>;
}

const FAQ = [
  ['¿Cómo subo un archivo?', 'Abre Files y arrástralo. La primera vez eliges su código de acceso: lo necesitarás para abrirlo, descargarlo o borrarlo.'],
  ['¿Cómo leo un archivo sin descargarlo?', 'En Hashcod Command, cada archivo tiene su ficha. Pulsa «Ver en la consola» o escribe hashcod ver "nombre del archivo".'],
  ['¿Qué incluye Hashcod Pro?', 'Hashcod Cloud (archivos permanentes de hasta 500 MB cada uno), los proyectos alojados, más servidores e invitar a un amigo 5 días, entre otras cosas.'],
  ['¿Cómo invito a alguien?', 'Con una cuenta Pro, pulsa «Invitar (5 días)» debajo del calendario: se copia un enlace de un solo uso.'],
  ['¿Qué es el consumo RaaS?', 'El uso de las herramientas del Toolbook se cuenta cada mes. El total acumulado aparece en Mi cuenta y debajo del gráfico de actividad.'],
  ['¿Cómo verifico una constancia?', 'Cualquiera puede comprobarla en /verify/HC-…: estado, firma, sello de tiempo y si el archivo coincide.'],
  ['¿Por qué no puedo entrar con VPN?', 'Por seguridad, la plataforma no funciona con VPN, proxy ni Tor. Desactívalos y vuelve a cargar la página.'],
];
function HelpSection() {
  return <>
    <div className="ic-faq">{FAQ.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
    <div className="ic-card ic-contact"><div><p className="ic-eyebrow">¿Necesitas ayuda?</p><p>Escribe a <a href="mailto:ceo@hashcodcodespace.dev">ceo@hashcodcodespace.dev</a></p></div>
      <a className="ic-button" href="/manual.pdf" target="_blank" rel="noopener">Manual en PDF</a></div>
  </>;
}

export default function InfoCenter({ section, onSection, onClose }) {
  const open = Boolean(section);
  const dialog = React.useRef(null), lastFocus = React.useRef(null);
  const account = useAccount(open);
  const files = useFilesSummary();
  React.useEffect(() => {
    if (!open) return undefined;
    lastFocus.current = document.activeElement;
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (event.key !== 'Tab' || !dialog.current) return;
      const nodes = [...dialog.current.querySelectorAll('button:not([disabled]), a[href], input, summary, [tabindex]:not([tabindex="-1"])')].filter(node => node.getClientRects().length);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    requestAnimationFrame(() => dialog.current?.querySelector('.ic-nav [aria-current="page"]')?.focus());
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous; try { lastFocus.current?.focus?.(); } catch { /* ignore */ } };
  }, [open, onClose]);
  if (!open) return null;
  const current = INFO_SECTIONS.find(item => item.value === section) || INFO_SECTIONS[0];
  const body = { 'info-start': <StartSection account={account} files={files} onClose={onClose} />, 'info-account': <AccountSection account={account} />,
    'info-status': <StatusSection open={open && current.value === 'info-status'} />, 'info-tools': <ToolsSection onClose={onClose} />,
    'info-files': <FilesSection files={files} onClose={onClose} />, 'info-commands': <CommandsSection onClose={onClose} />,
    'info-keys': <KeysSection onClose={onClose} />, 'info-security': <SecuritySection />, 'info-help': <HelpSection /> }[current.value];
  return createPortal(<div className="ic-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="ic-shell" role="dialog" aria-modal="true" aria-labelledby="ic-title" data-section={current.value}>
      <nav className="ic-nav" aria-label="Secciones del centro de información">
        <p className="ic-brand">Centro de información</p>
        {INFO_SECTIONS.map(item => <button key={item.value} type="button" className="ic-nav-item" aria-current={item.value === current.value ? 'page' : undefined} onClick={() => onSection(item.value)}>
          <Icon icon={item.icon} size={16} /><span>{item.label}</span></button>)}
      </nav>
      <div className="ic-main">
        <header className="ic-header"><div><p className="ic-eyebrow">{current.label}</p><h2 id="ic-title">{current.title}</h2></div>
          <button type="button" className="ic-icon-button ic-close" aria-label="Cerrar el centro de información" onClick={onClose}><Icon icon={Cancel01Icon} size={16} /></button></header>
        <div className="ic-body" key={current.value}>{body}</div>
      </div>
    </section>
  </div>, document.body);
}
