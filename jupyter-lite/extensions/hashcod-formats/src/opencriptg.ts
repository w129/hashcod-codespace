// OpencriptG inside the Jupyter: the platform's generator of cryptographic codes (inventory OCG of 10,100 types — keys, tokens,
// hashes, UUIDs, passwords… — in /opencryptg/data/catalog.js and its engines in generators.js). Codes are generated IN THE BROWSER
// with Web Crypto; nothing is sent unless the user registers a code in the uniqueness ledger (/api/opencrypt/claim) or saves it
// to a file of the file browser.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget, Notification } from '@jupyterlab/apputils';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';
import { opencriptgSvg } from './opencriptgIcon';

export const opencriptgIcon = new LabIcon({ name: 'hashcod:opencriptg', svgstr: opencriptgSvg });
interface OcgType { id: string; label: string; engine?: string; entropy?: string; space?: string; std?: string; about?: string; badge?: string; hasLen?: boolean; category: string; categoryId: string; }
type Win = typeof window & { OCG_CATALOG?: { id: string; label: string; types?: Omit<OcgType, 'category' | 'categoryId'>[] }[]; OCG_GEN?: { generate(id: string, len: number, opts: Record<string, boolean>): Promise<string> | string } };

let loading: Promise<void> | null = null;
function script(src: string): Promise<void> { return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => ko(new Error(src)); document.head.append(s); }); }
function loadEngine(): Promise<void> {
  const w = window as Win;
  loading ??= (async () => { if (!w.OCG_CATALOG) await script('/opencryptg/data/catalog.js?v=20260922a'); if (!w.OCG_GEN) await script('/opencryptg/data/generators.js?v=20260922a'); })().catch(e => { loading = null; throw e; });
  return loading;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };

class OpencriptgPanel extends Widget {
  private all: OcgType[] = [];
  private out = el('textarea', { class: 'ocg-out', rows: '8', readonly: '', 'aria-label': 'Códigos generados', spellcheck: 'false' });
  private msg = el('p', { class: 'ocg-msg', role: 'status' });
  private type = el('select', { 'aria-label': 'Tipo de código' });
  private cat = el('select', { 'aria-label': 'Categoría' });
  private search = el('input', { type: 'search', placeholder: 'Buscar entre los tipos (AES, JWT, UUID, Ed25519…)', 'aria-label': 'Buscar tipo' });
  private len = el('input', { type: 'number', min: '4', max: '4096', value: '32', 'aria-label': 'Longitud' });
  private count = el('input', { type: 'number', min: '1', max: '500', value: '1', 'aria-label': 'Cantidad' });
  private meta = el('dl', { class: 'ocg-meta' });
  private stats = el('p', { class: 'ocg-stats' });
  private opts: Record<string, HTMLInputElement> = {};

  private envBatch: { type: OcgType; names: string[]; values: string[] } | null = null;
  private envStatus = el('p', { class: 'ocg-msg', role: 'status' });
  private envResults = el('div', { class: 'ocg-env-results' });
  private envRows = el('div');
  private envType = el('span');
  private envTree = el('div', { class: 'ocg-env-json' });
  private envRequest = el('div', { class: 'ocg-env-card', 'aria-label': 'Detalle de la solicitud' });
  private envLaunch = el('button', { type: 'button', class: 'ocg-btn', title: 'Lanzar vista HTTPS' }, 'Lanzar JSON');
  private envDownload = el('button', { type: 'button', class: 'ocg-btn' }, 'Descargar JSON');
  constructor(private app: JupyterFrontEnd, private cwd: () => string) {
    super();
    this.id = 'hashcod-opencriptg'; this.addClass('ocg-panel');
    this.title.label = 'OpencriptG'; this.title.icon = opencriptgIcon; this.title.closable = true;
    const mark = el('span', { class: 'ocg-mark' }); opencriptgIcon.element({ container: mark, height: '40px', width: '40px' });
    const optRow = el('div', { class: 'ocg-row' }, ...([['upper', 'A-Z'], ['lower', 'a-z'], ['num', '0-9'], ['sym', 'Símbolos']] as const).map(([k, l]) => { const c = el('input', { type: 'checkbox' }) as HTMLInputElement; c.checked = k !== 'sym'; this.opts[k] = c; return el('label', {}, c, ' ' + l); }));
    const btn = (label: string, fn: () => void, cls = '') => { const b = el('button', { type: 'button', class: 'ocg-btn ' + cls }, label); b.addEventListener('click', fn); return b; };
    this.node.append(
      el('header', { class: 'ocg-head' }, mark, el('div', {}, el('h2', {}, 'OpencriptG'), el('p', {}, 'Generador de códigos criptográficos del inventario OCG. Se generan en tu navegador con Web Crypto.')), this.stats),
      el('div', { class: 'ocg-grid' }, el('label', {}, 'Categoría', this.cat), el('label', { class: 'ocg-wide' }, 'Buscar', this.search), el('label', { class: 'ocg-wide' }, 'Tipo', this.type),
        el('label', {}, 'Longitud', this.len), el('label', {}, 'Cantidad', this.count)),
      optRow, this.meta,
      el('div', { class: 'ocg-row' }, btn('Generar', () => void this.generate(), 'ocg-btn--primary'), btn('Copiar', () => void this.copy()), btn('Guardar en archivo', () => void this.save()), btn('Registrar como único', () => void this.claim()), btn('Limpiar', () => { this.out.value = ''; })),
      this.out, this.msg, this.makeEnvSection());
    this.cat.addEventListener('change', () => this.fill()); this.search.addEventListener('input', () => this.fill()); this.type.addEventListener('change', () => this.describe());
    void this.init();
  }
  private say(t: string, cls = ''): void { this.msg.textContent = t; this.msg.className = 'ocg-msg ' + cls; }
  private async init(): Promise<void> {
    this.say('Cargando el inventario OCG…');
    try { await loadEngine(); } catch { this.say('No se pudo cargar el inventario OCG (/opencryptg/data). Ábrelo desde hashcodcodespace.dev/jupyter.', 'err'); return; }
    const cats = (window as Win).OCG_CATALOG ?? [];
    this.all = cats.flatMap(c => (c.types ?? []).map(t => ({ ...t, category: c.label, categoryId: c.id })));
    this.cat.replaceChildren(el('option', { value: 'all' }, 'Todas las categorías'), ...cats.map(c => el('option', { value: c.id }, c.label)));
    this.stats.textContent = `${cats.length} categorías · ${this.all.length.toLocaleString('es')} tipos`;
    this.fill(); this.say('Inventario OCG listo.', 'ok');
    fetch('/api/opencrypt/status', { cache: 'no-store' }).then(r => r.json()).then(d => { if (d?.ok) this.stats.textContent += ` · ledger ${d.ledger_count ?? 0}`; }).catch(() => undefined);
  }
  private filtered(): OcgType[] {
    const q = this.search.value.trim().toLowerCase(), c = this.cat.value;
    return this.all.filter(t => (c === 'all' || t.categoryId === c) && (!q || [t.id, t.label, t.badge, t.engine, t.std, t.about, t.category].join(' ').toLowerCase().includes(q)));
  }
  private fill(): void {
    const list = this.filtered();
    this.type.replaceChildren(...(list.length ? list.slice(0, 2000).map(t => el('option', { value: t.id }, `${t.label} · ${t.category}`)) : [el('option', { value: '' }, 'Sin resultados')]));
    this.describe();
  }
  private current(): OcgType | undefined { return this.all.find(t => t.id === this.type.value); }
  private describe(): void {
    const t = this.current();
    this.meta.replaceChildren(...(t ? [['Motor', t.engine], ['Entropía', t.entropy], ['Espacio', t.space], ['Estándar', t.std]] : []).flatMap(([k, v]) => [el('dt', {}, k as string), el('dd', {}, (v as string) || '—')]));
    (this.len as HTMLInputElement).disabled = !t || (!t.hasLen && !/^pwd_|^password$|^random_/.test(t.id));
  }

  private makeEnvSection(): HTMLElement {
    const generate = el('button', { type: 'button', class: 'ocg-btn' }, 'Generar 3 variables');
    generate.addEventListener('click', () => void this.generateEnv(generate));
    this.envDownload.addEventListener('click', () => this.downloadEnv());
    const icon = new LabIcon({ name: 'hashcod:opencriptg-launch-json', svgstr:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16"><path d="M14 4h6v6m0-6-9 9m7 0v6H5V6h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' });
    icon.element({ container: this.envLaunch, tag: 'span', elementPosition: 'center' });
    this.envLaunch.addEventListener('click', () => void this.launchEnv());
    this.envRequest.hidden = true;
    this.envResults.hidden = true;
    this.envResults.append(
      el('div', { class: 'ocg-env-card' },
        el('header', { class: 'ocg-env-bar' }, el('strong', {}, 'Variables de entorno · 3'), this.envType),
        this.envRows),
      el('div', { class: 'ocg-env-card' },
        el('header', { class: 'ocg-env-bar' }, el('strong', {}, 'JSON'), el('div', { class: 'ocg-row' }, this.envDownload, this.envLaunch)),
        this.envTree), this.envRequest
    );
    return el('section', { class: 'ocg-env', 'aria-label': 'Variables de entorno' },
      el('div', { class: 'ocg-env-bar' }, el('h3', {}, 'Variables de entorno'), generate), this.envStatus, this.envResults);
  }

  private async generateEnv(button: HTMLButtonElement): Promise<void> {
    const type = this.current(), gen = (window as Win).OCG_GEN;
    if (!type || !gen) {
      this.setEnvStatus('Elige un tipo de código disponible.', true);
      return;
    }
    button.disabled = true;
    this.setEnvStatus('Generando tres variables…');
    try {
      const values = await this.generateCodes(type, gen, 3);
      if (this.isDisposed) return;
      const names = this.envBatch?.names ?? ['OCG_SECRET_1', 'OCG_SECRET_2', 'OCG_SECRET_3'];
      this.envBatch = { type, names, values };
      this.envType.textContent = type.label;
      this.envRows.replaceChildren(...values.map((value, index) => {
        const name = el('input', { value: names[index], spellcheck: 'false', autocomplete: 'off',
          'aria-label': 'Nombre de variable ' + (index + 1) });
        name.addEventListener('input', () => {
          names[index] = name.value;
          this.renderEnvJson();
        });
        const output = el('pre', {}, '••••••••••••');
        const reveal = el('button', { type: 'button', class: 'ocg-btn', 'aria-pressed': 'false' }, 'Mostrar');
        reveal.addEventListener('click', () => {
          const visible = reveal.getAttribute('aria-pressed') !== 'true';
          reveal.setAttribute('aria-pressed', String(visible));
          reveal.textContent = visible ? 'Ocultar' : 'Mostrar';
          output.textContent = visible ? value : '••••••••••••';
        });
        const copy = el('button', { type: 'button', class: 'ocg-btn' }, 'Copiar');
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(value);
            Notification.success('Variable copiada.', { autoClose: 2000 });
          } catch {
            this.setEnvStatus('No se pudo copiar la variable. Puedes mostrarla y seleccionarla.', true);
          }
        });
        return el('div', { class: 'ocg-env-row' }, name, el('span', { class: 'ocg-env-badge' }, 'production'),
          output, el('div', { class: 'ocg-row' }, reveal, copy));
      }));
      this.envTree.replaceChildren();
      this.renderEnvJson();
      this.envResults.hidden = false;
    } catch {
      this.setEnvStatus('No se pudieron generar las tres variables con este tipo de código.', true);
    } finally {
      button.disabled = false;
    }
  }

  private setEnvStatus(message: string, error = false): void {
    this.envStatus.textContent = message;
    this.envStatus.classList.toggle('err', error);
  }

  private envData() {
    if (!this.envBatch) return null;
    const { names, type, values } = this.envBatch;
    const valid = names.map(name => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      && names.indexOf(name) === names.lastIndexOf(name));
    this.envRows.querySelectorAll('input').forEach((input, index) =>
      input.setAttribute('aria-invalid', String(!valid[index])));
    if (!valid.every(Boolean)) return null;
    return {
      environment: 'production',
      code: type.id,
      variables: Object.fromEntries(names.map((name, index) => [name, values[index]]))
    };
  }

  private renderEnvJson(): void {
    const data = this.envData();
    this.envDownload.disabled = !data;
    this.envLaunch.disabled = !data;
    this.envRequest.hidden = true;
    const rootOpen = this.envTree.querySelector('details')?.open ?? true;
    const variablesOpen = this.envTree.querySelector<HTMLDetailsElement>('details details')?.open ?? false;
    this.envTree.replaceChildren();
    if (!data) {
      this.setEnvStatus('Usa nombres únicos que empiecen con una letra o _ y contengan solo letras, números o _.', true);
      return;
    }
    this.setEnvStatus('');
    const entry = (key: string, value: string) => el('div', { class: 'ocg-env-json-line' },
      el('span', {}, JSON.stringify(key) + ': '), JSON.stringify(value));
    const variables = el('details', { class: 'ocg-env-json-line' }, el('summary', {}, '"variables": {3 campos}'),
      ...Object.entries(data.variables).map(([key, value]) => entry(key, value)));
    variables.open = variablesOpen;
    const root = el('details', {}, el('summary', {}, '"response": {3 campos}'),
      entry('environment', data.environment), entry('code', data.code), variables);
    root.open = rootOpen;
    this.envTree.append(root);
  }


  private async launchEnv(): Promise<void> {
    const data = this.envData();
    if (!data) return;
    const id = crypto.randomUUID();
    const url = new URL('/json/opencriptg', window.location.origin);
    url.hash = id;
    const json = JSON.stringify(data, null, 2);
    const key = 'hashcod:opencriptg:preview:' + id;
    const expires = Date.now() + 15 * 60_000;
    try {
      for (const oldKey of Object.keys(localStorage)) {
        if (!oldKey.startsWith('hashcod:opencriptg:preview:')) continue;
        const saved = localStorage.getItem(oldKey);
        if (!saved || Number(saved.split('\n', 1)[0]) <= Date.now()) localStorage.removeItem(oldKey);
      }
      localStorage.setItem(key, expires + '\n' + json);
    } catch {
      this.setEnvStatus('El navegador no pudo guardar la vista temporal del JSON.', true);
      return;
    }
    setTimeout(() => { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } }, expires - Date.now());

    const link = el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, url.href);
    const status = el('span', { role: 'status' }, 'Cargando…');
    const headers = el('pre');
    const response = el('details', {}, el('summary', {}, 'Respuesta JSON'), el('pre', {}, json));
    const headerDetails = el('details', {}, el('summary', {}, 'Encabezados'), headers);
    this.envRequest.replaceChildren(
      el('header', { class: 'ocg-env-bar' }, el('strong', {}, 'GET'), link, status),
      el('div', { class: 'ocg-env-inspector' }, response, headerDetails,
        el('p', {}, 'Vista temporal en este navegador · 15 min'))
    );
    this.envRequest.hidden = false;
    window.open(url.href, '_blank', 'noopener,noreferrer');
    const started = performance.now();
    try {
      const request = await fetch(url.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
      status.textContent = request.status
        ? request.status + ' · ' + Math.round(performance.now() - started) + ' ms'
        : 'Sesión requerida';
      headers.textContent = ['content-type', 'cache-control'].map(name =>
        name + ': ' + (request.headers.get(name) ?? '—')).join('\n');
    } catch {
      status.textContent = 'Solicitud no disponible';
    }
  }

  private downloadEnv(): void {
    const data = this.envData();
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
    const link = el('a', { href: url, download: 'opencriptg-env.json' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async generateCodes(type: OcgType, gen: NonNullable<Win['OCG_GEN']>, count: number): Promise<string[]> {
    const len = Math.max(4, Math.min(4096, parseInt(this.len.value, 10) || 32));
    const opts = Object.fromEntries(Object.entries(this.opts).map(([key, input]) => [key, input.checked]));
    const codes: string[] = [];
    for (let index = 0; index < count; index++) {
      codes.push(String(await gen.generate(type.id, len, opts)));
    }
    return codes;
  }

  async generate(): Promise<string[]> {
    const t = this.current(), gen = (window as Win).OCG_GEN;
    if (!t || !gen) { this.say('Elige un tipo (o espera a que cargue el inventario).', 'err'); return []; }
    const n = Math.max(1, Math.min(500, parseInt(this.count.value, 10) || 1));
    try {
      const codes = await this.generateCodes(t, gen, n);
      this.out.value = codes.join('\n'); this.say(`${n} código(s) generado(s): ${t.label}`, 'ok'); return codes;
    } catch (e) { this.say(`Error al generar: ${(e as Error).message ?? e}`, 'err'); return []; }
  }
  private async copy(): Promise<void> { if (!this.out.value) return this.say('No hay códigos para copiar.', 'err'); try { await navigator.clipboard.writeText(this.out.value); this.say('Copiado al portapapeles.', 'ok'); } catch { this.out.select(); this.say('Selecciona y copia con Ctrl+C.', 'err'); } }
  private async save(): Promise<void> {
    if (!this.out.value) return this.say('Primero genera códigos.', 'err');
    const t = this.current(), dir = this.cwd(), name = `opencriptg-${(t?.id ?? 'codigos').replace(/[^\w-]+/g, '-')}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`;
    const path = dir ? `${dir}/${name}` : name;
    await this.app.serviceManager.contents.save(path, { type: 'file', format: 'text', content: `# OpencriptG · ${t?.label ?? ''} · ${new Date().toISOString()}\n# Trátalos como secretos.\n${this.out.value}\n` });
    this.say(`Guardado en ${path}`, 'ok'); Notification.success(`OpencriptG: guardado en ${path}`, { autoClose: 4000 });
  }
  private async claim(): Promise<void> {
    const t = this.current(), codes = this.out.value.split('\n').filter(Boolean);
    if (!t || !codes.length) return this.say('Primero genera códigos.', 'err');
    try {
      const r = await fetch('/api/opencrypt/claim', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codes: codes.slice(0, 200).map(code => ({ type_id: t.id, label: t.label, code })) }) });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'no se pudo registrar');
      this.say((d.rejected || []).length ? `${(d.rejected || []).length} duplicado(s) rechazado(s) por el ledger.` : `Registrado(s) como único(s) · ledger ${d.ledger_count ?? '—'}`, (d.rejected || []).length ? 'err' : 'ok');
    } catch (e) { this.say(`Registro no disponible: ${(e as Error).message}`, 'err'); }
  }
}

export function addOpencriptg(app: JupyterFrontEnd, cwd: () => string): string {
  const command = 'hashcod-formats:opencriptg';
  let area: MainAreaWidget<OpencriptgPanel> | null = null;
  app.commands.addCommand(command, {
    label: 'OpencriptG', caption: 'Generador de códigos criptográficos (inventario OCG de 10.100 tipos)', icon: opencriptgIcon,
    execute: () => { if (!area || area.isDisposed) { area = new MainAreaWidget({ content: new OpencriptgPanel(app, cwd) }); area.id = 'hashcod-opencriptg-area'; area.title.label = 'OpencriptG'; area.title.icon = opencriptgIcon; area.title.closable = true; }
      if (!area.isAttached) app.shell.add(area, 'main'); app.shell.activateById(area.id); return area; },
  });
  return command;
}
