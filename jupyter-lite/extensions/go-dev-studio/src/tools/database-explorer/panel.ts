// Database Explorer: connections (SQLite files of the file browser, PostgreSQL databases kept in this browser), connection test,
// tables and columns, SQL queries with a result grid, cancel, export to CSV / JSON. Read-only by default (enforced by the engine);
// allowing writes asks first, and every query run with writes allowed asks again. SQL is only what the user types here.
// GoLand reference: database/tip001 (queries; its MongoDB example needs a server — listed as a later adapter).
import { icons } from '../../launcher/registerIcons';
import { logDiagnostic, notifyError, notifySuccess } from '../../shared/notifications';
import { ToolPanel, badge, button, clear, confirm, emptyState, errorState, field, fmtMs, form, h, input, loadingState, plural, select } from '../../shared/ui';
import { exists, type ToolContext } from '../../shared/workspace';
import { PgliteAdapter, SqliteAdapter, type Adapter, type QueryResult, type Table } from './adapters';

interface Conn { id: string; kind: 'sqlite' | 'pglite'; name: string; path?: string; }
const CONN_KEY = 'godev.db.connections';
const MAX_ROWS = 1000;

function loadConns(): Conn[] { try { return JSON.parse(localStorage.getItem(CONN_KEY) || '[]'); } catch { return []; } }
function saveConns(c: Conn[]): void { try { localStorage.setItem(CONN_KEY, JSON.stringify(c)); } catch { /* ignore */ } }

function b64ToBytes(b64: string): Uint8Array { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
function bytesToB64(b: Uint8Array): string { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }

export class DatabasePanel extends ToolPanel {
  private conns = loadConns();
  private active: Conn | null = null;
  private adapter: Adapter | null = null;
  private side = h('div', { class: 'godev-card godev-db__side' });
  private tree = h('div', { class: 'godev-db__tree' });
  private editor = h('textarea', { class: 'godev-sql', spellcheck: false, rows: 8, 'aria-label': 'Consulta SQL', placeholder: 'SELECT * FROM … (Ctrl+Enter para ejecutar)' }) as HTMLTextAreaElement;
  private results = h('div', { class: 'godev-card godev-db__results' });
  private writable = false;
  private writeToggle = h('input', { type: 'checkbox' }) as HTMLInputElement;
  private runBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private last: QueryResult | null = null;
  private dirty = false;

  constructor(private ctx: ToolContext) {
    super('godev-database', 'Database Explorer', 'SQLite y PostgreSQL de verdad, dentro del navegador. Solo lectura salvo que permitas escribir.', icons.database);
    this.runBtn = button('Ejecutar', () => void this.run(), { kind: 'primary', title: 'Ctrl+Enter' });
    this.cancelBtn = button('Cancelar', () => this.cancel(), { kind: 'danger', disabled: true });
    this.writeToggle.addEventListener('change', () => void this.toggleWrite());
    this.editor.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter' && ((e as KeyboardEvent).ctrlKey || (e as KeyboardEvent).metaKey)) { e.preventDefault(); void this.run(); } });
    this.toolbar.append(button('Nueva conexión', () => void this.newConn()), this.runBtn, this.cancelBtn,
      h('label', { class: 'godev-check' }, this.writeToggle, 'Permitir escritura'),
      button('Exportar CSV', () => void this.exportAs('csv'), { kind: 'ghost' }), button('Exportar JSON', () => void this.exportAs('json'), { kind: 'ghost' }));
    this.body.append(h('div', { class: 'godev-db' }, this.side, h('div', { class: 'godev-db__main' }, h('div', { class: 'godev-card' }, this.editor), this.results)));
    this.renderSide();
    clear(this.results, emptyState('Sin consulta', 'Conecta una base de datos a la izquierda, escribe SQL y pulsa Ejecutar.'));
  }

  private renderSide(): void {
    clear(this.side, h('h3', { class: 'godev-card__title' }, 'Conexiones'),
      this.conns.length ? h('ul', { class: 'godev-list' }, ...this.conns.map(c => h('li', { class: `godev-row ${this.active?.id === c.id ? 'is-selected' : ''}` },
        h('button', { class: 'godev-linkbtn', type: 'button', on: { click: () => void this.connect(c) } }, badge(c.kind === 'sqlite' ? 'SQLite' : 'PostgreSQL', 'info'), ' ', c.name),
        button('Quitar', () => { this.conns = this.conns.filter(x => x.id !== c.id); saveConns(this.conns); if (this.active?.id === c.id) this.disconnect(); this.renderSide(); }, { kind: 'ghost', title: 'Quita la conexión de la lista (no borra datos)' })))) : h('p', { class: 'godev-muted' }, 'Ninguna todavía.'),
      h('div', { class: 'godev-note godev-muted' }, 'No disponibles en el navegador (necesitan una conexión TCP a un servidor): PostgreSQL remoto, MySQL y MongoDB.'),
      this.tree);
  }

  private async newConn(): Promise<void> {
    const kind = select([['sqlite', 'SQLite · archivo del explorador'], ['pglite', 'PostgreSQL · base guardada en este navegador'], ['remote', 'PostgreSQL remoto / MySQL / MongoDB (no disponible)']], 'sqlite');
    const name = input('', { placeholder: 'datos.sqlite o mi_base' });
    const create = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const v = await form('Nueva conexión', h('div', { class: 'godev-form' }, field('Tipo', kind), field('Archivo (SQLite) o nombre (PostgreSQL)', name, 'SQLite: ruta en el explorador, ej. datos/tienda.sqlite'), h('label', { class: 'godev-check' }, create, 'SQLite: crear el archivo si no existe')),
      'Conectar', () => ({ kind: kind.value, name: name.value.trim(), create: create.checked ? '1' : '' }));
    if (!v) return;
    if (v.kind === 'remote') { notifyError('Database Explorer', 'el navegador no puede abrir conexiones TCP a servidores de bases de datos; usa SQLite o PostgreSQL local'); return; }
    if (!v.name) { notifyError('Database Explorer', 'indica el archivo o el nombre'); return; }
    if (v.kind === 'pglite' && !/^[a-z][a-z0-9_]{0,40}$/.test(v.name)) { notifyError('Database Explorer', 'nombre de base: minúsculas, números y _'); return; }
    if (v.kind === 'sqlite') {
      if (!(await exists(this.ctx, v.name))) {
        if (!v.create) { notifyError('Database Explorer', `${v.name} no existe; marca «crear el archivo»`); return; }
        await this.ctx.contents.save(v.name, { type: 'file', format: 'base64', content: '' });
      }
    }
    const c: Conn = { id: `${v.kind}:${v.name}`, kind: v.kind as Conn['kind'], name: v.name, path: v.kind === 'sqlite' ? v.name : undefined };
    if (!this.conns.some(x => x.id === c.id)) { this.conns.push(c); saveConns(this.conns); }
    await this.connect(c);
  }

  private disconnect(): void {
    this.adapter?.close();
    this.adapter = null;
    this.active = null;
    this.dirty = false;
  }

  private async connect(c: Conn): Promise<void> {
    this.disconnect();
    this.active = c;
    this.renderSide();
    clear(this.tree, loadingState('Conectando…'));
    this.adapter = c.kind === 'sqlite'
      ? new SqliteAdapter(async () => {
        const f = await this.ctx.contents.get(c.path!, { content: true, format: 'base64', type: 'file' });
        const content = String(f.content ?? '');
        return content ? b64ToBytes(content) : null;
      })
      : new PgliteAdapter(c.name);
    try {
      const version = await this.adapter.test();
      this.setStatus(`${c.name} · ${version} · ${this.writable ? 'escritura permitida' : 'solo lectura'}`, 'ok');
      await this.renderTree();
    } catch (e) {
      clear(this.tree, errorState('No se pudo conectar: ' + (e as Error).message, () => void this.connect(c)));
      logDiagnostic('Database Explorer', `conectar ${c.id}: ${(e as Error).message}`, e);
      this.setStatus('sin conexión', 'error');
    }
  }

  private async renderTree(): Promise<void> {
    if (!this.adapter) return;
    let tables: Table[];
    try { tables = await this.adapter.tables(); } catch (e) { clear(this.tree, errorState((e as Error).message)); return; }
    clear(this.tree, h('h3', { class: 'godev-card__title' }, `Tablas (${tables.length})`),
      tables.length ? h('ul', { class: 'godev-tree' }, ...tables.map(t => h('li', { class: 'godev-tree__item' },
        h('details', null, h('summary', null, badge(t.kind === 'view' ? 'vista' : 'tabla', 'muted'), ' ', h('code', null, t.schema === 'main' || t.schema === 'public' ? t.name : `${t.schema}.${t.name}`),
          ' ', h('button', { class: 'godev-linkbtn', type: 'button', title: 'Escribe un SELECT de esta tabla', on: { click: (e: Event) => { e.preventDefault(); this.editor.value = `SELECT * FROM ${this.quote(t)} LIMIT 100;`; this.editor.focus(); } } }, 'consultar')),
          h('ul', { class: 'godev-list godev-list--dense' }, ...t.columns.map(c => h('li', null, h('code', null, c.name), ' ', h('span', { class: 'godev-muted' }, c.type + (c.nullable ? '' : ' NOT NULL')), c.pk ? badge('PK', 'info') : null))))))) : h('p', { class: 'godev-muted' }, 'La base está vacía. Permite escritura para crear tablas.'));
  }

  private quote(t: Table): string {
    const q = (s: string) => /^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
    return t.schema === 'main' || t.schema === 'public' ? q(t.name) : `${q(t.schema)}.${q(t.name)}`;
  }

  private async toggleWrite(): Promise<void> {
    if (this.writeToggle.checked) {
      const ok = await confirm('Permitir escritura', 'Las consultas podrán modificar o borrar datos de esta base. Se te pedirá confirmación antes de cada ejecución. ¿Continuar?', 'Permitir', true);
      if (!ok) { this.writeToggle.checked = false; return; }
    }
    this.writable = this.writeToggle.checked;
    if (this.active) this.setStatus(`${this.active.name} · ${this.writable ? 'escritura permitida' : 'solo lectura'}`, this.writable ? 'warn' : 'ok');
  }

  private async run(): Promise<void> {
    const sql = this.editor.value.trim();
    if (!this.adapter || !this.active) { notifyError('Database Explorer', 'conecta una base de datos primero'); return; }
    if (!sql) return;
    if (this.writable && !(await confirm('Ejecutar con escritura permitida', h('div', null, h('p', null, 'Esta consulta puede modificar datos:'), h('pre', { class: 'godev-output' }, sql)), 'Ejecutar', true))) return;
    this.runBtn.disabled = true;
    this.cancelBtn.disabled = false;
    clear(this.results, loadingState('Ejecutando…'));
    try {
      const res = await this.adapter.query(sql, this.writable);
      this.last = [...res].reverse().find(r => r.columns.length) ?? res[res.length - 1];
      this.renderResult(res);
      if (this.writable && res.some(r => r.affected > 0 || !r.columns.length)) {
        this.dirty = this.active.kind === 'sqlite';
        await this.renderTree();
        if (this.dirty) this.offerSave();
      }
    } catch (e) {
      const msg = (e as Error).message;
      const ro = /readonly|read-only|query_only|read only/i.test(msg);
      clear(this.results, errorState(ro ? 'La base está en solo lectura: activa «Permitir escritura» para modificar datos. (' + msg + ')' : msg));
      if (!/cancelada/.test(msg)) logDiagnostic('Database Explorer', msg, sql.slice(0, 500));
    } finally {
      this.runBtn.disabled = false;
      this.cancelBtn.disabled = true;
    }
  }

  private cancel(): void {
    this.adapter?.cancel();
    this.setStatus('consulta cancelada; la conexión se reabrirá en la siguiente', 'warn');
  }

  private renderResult(res: QueryResult[]): void {
    const r = this.last!;
    const shown = r.rows.slice(0, MAX_ROWS);
    const cell = (v: unknown) => v === null || v === undefined ? h('span', { class: 'godev-null' }, 'NULL') : v instanceof Uint8Array ? h('span', { class: 'godev-muted' }, `(${v.length} bytes)`) : String(typeof v === 'object' ? JSON.stringify(v) : v);
    clear(this.results,
      h('div', { class: 'godev-summary' }, badge(plural(r.rows.length, 'fila'), 'info'), r.affected ? badge(plural(r.affected, 'modificada'), 'warn') : null, h('span', { class: 'godev-muted' }, fmtMs(r.ms)), res.length > 1 ? h('span', { class: 'godev-muted' }, `${res.length} sentencias; se muestra el último resultado`) : null),
      r.columns.length ? h('div', { class: 'godev-grid-wrap' }, h('table', { class: 'godev-table godev-table--data' },
        h('thead', null, h('tr', null, ...r.columns.map(c => h('th', { scope: 'col' }, c)))),
        h('tbody', null, ...shown.map(row => h('tr', null, ...row.map(v => h('td', null, cell(v)))))))) : h('p', { class: 'godev-muted' }, 'La sentencia no devuelve filas.'),
      r.rows.length > MAX_ROWS ? h('p', { class: 'godev-muted' }, `Se muestran ${MAX_ROWS} de ${r.rows.length} filas; la exportación incluye todas.`) : null);
  }

  private offerSave(): void {
    if (!this.active?.path) return;
    this.results.prepend(h('div', { class: 'godev-note godev-note--warn' }, `Los cambios están en memoria. `, button(`Guardar en ${this.active.path}`, () => void this.saveSqlite(), { kind: 'primary' })));
  }

  private async saveSqlite(): Promise<void> {
    if (!this.adapter?.export || !this.active?.path) return;
    if (!(await confirm('Guardar la base de datos', `Se reemplazará ${this.active.path} con la base modificada.`, 'Guardar', true))) return;
    try {
      const bytes = await this.adapter.export();
      await this.ctx.contents.save(this.active.path, { type: 'file', format: 'base64', content: bytesToB64(bytes) });
      this.dirty = false;
      notifySuccess(`Guardado ${this.active.path}`);
    } catch (e) { notifyError('Database Explorer', 'no se pudo guardar: ' + (e as Error).message, e); }
  }

  private async exportAs(fmt: 'csv' | 'json'): Promise<void> {
    const r = this.last;
    if (!r || !r.columns.length) { notifyError('Database Explorer', 'no hay resultados que exportar'); return; }
    const text = fmt === 'json'
      ? JSON.stringify(r.rows.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i] instanceof Uint8Array ? null : row[i]]))), null, 2)
      : [r.columns, ...r.rows].map(row => row.map(v => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
    const nameIn = input(`resultado.${fmt}`);
    const v = await form(`Exportar ${fmt.toUpperCase()}`, h('div', { class: 'godev-form' }, field('Guardar como (en el explorador)', nameIn)), 'Exportar', () => ({ name: nameIn.value.trim() }));
    if (!v || !v.name) return;
    if ((await exists(this.ctx, v.name)) && !(await confirm('El archivo ya existe', `¿Reemplazar ${v.name}?`, 'Reemplazar', true))) return;
    await this.ctx.contents.save(v.name, { type: 'file', format: 'text', content: text });
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: fmt === 'json' ? 'application/json' : 'text/csv' })), download: v.name.split('/').pop() });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    notifySuccess(`Exportado a ${v.name}`);
  }

  dispose(): void { this.disconnect(); super.dispose(); }
}
