// Smart Refactor: rename (every reference in the package, resolved by go/types), organize imports, extract variable / constant,
// implement an interface, extract an interface. The engine type-checks the result and refuses any change that adds errors or could
// change behaviour; refusals say why. Every change is previewed as a diff, applied only on «Aplicar», after a backup copy of each
// file is written to .godev-backups/ (restorable from here). Moving code and changing signatures need gopls: shown as unavailable.
// GoLand references: refactoring/tip001 (implement interface), tip002 (signatures, moves), tip003 (extract interface), tip004
// (extract variable / constant).
import { icons } from '../../launcher/registerIcons';
import { notifyError, notifySuccess, logDiagnostic } from '../../shared/notifications';
import type { RefactorResult } from '../../shared/types';
import { EngineError } from '../../shared/apiClient';
import { ToolPanel, badge, button, clear, confirm, diffView, emptyState, field, form, h, input, loadingState } from '../../shared/ui';
import { activeGoEditor, noGoMessage, analysisRequest, ensureDir, indexToByte, join, readText, writeText, type ToolContext } from '../../shared/workspace';

const BACKUPS = '.godev-backups';

export class RefactorPanel extends ToolPanel {
  private preview = h('div', { class: 'godev-preview' });
  private backups = h('div', { class: 'godev-card' });

  constructor(private ctx: ToolContext) {
    super('godev-refactor', 'Smart Refactor', 'Cambios estructurales sobre el código del editor activo, verificados con go/types. Siempre ves el cambio antes, y queda una copia para recuperarlo.', icons.refactor);
    const ops: Array<[string, () => void, string]> = [
      ['Renombrar', () => void this.rename(), 'Renombra el símbolo bajo el cursor en todo el paquete'],
      ['Organizar importaciones', () => void this.simple('organizeImports', 'Organizar importaciones'), 'Quita las que sobran, añade las de la biblioteca estándar que faltan y las ordena'],
      ['Extraer variable', () => void this.extract('extractVariable', 'variable'), 'Selecciona una expresión'],
      ['Extraer constante', () => void this.extract('extractConstant', 'constante'), 'Selecciona una expresión constante'],
      ['Implementar interfaz', () => void this.implement(), 'Añade los métodos que faltan a un tipo'],
      ['Extraer interfaz', () => void this.extractIface(), 'Declara una interfaz con los métodos de un tipo'],
    ];
    this.toolbar.append(...ops.map(([l, f, t], i) => button(l, f, { kind: i === 0 ? 'primary' : undefined, title: t })));
    this.toolbar.append(button('Cambiar firma / mover', () => undefined, { disabled: true, title: 'No disponible: necesita gopls, que no funciona en el navegador' }));
    this.body.append(this.preview, this.backups);
    this.idle();
    ctx.editors.currentChanged.connect(() => { if (!this.preview.querySelector('.godev-diff, .godev-loading')) this.idle(); });
    void this.listBackups();
  }

  private noGo(): void {
    clear(this.preview, emptyState('Necesitas un archivo Go', noGoMessage(this.ctx),
      button('Crear un archivo Go', () => void this.ctx.app.commands.execute('godev:file-creator'), { kind: 'primary' })));
  }

  private idle(): void {
    const ed = activeGoEditor(this.ctx);
    if (!ed) { this.noGo(); return; }
    clear(this.preview, emptyState('Elige una refactorización', `Trabajando en ${ed.path}. Coloca el cursor (o selecciona) y pulsa una acción: verás el cambio aquí antes de aplicarlo.`));
  }

  private editorState(): { path: string; text: string; start: number; end: number; word: string } | null {
    const ed = activeGoEditor(this.ctx);
    if (!ed) { this.noGo(); return null; }
    const text = ed.editor.model.sharedModel.getSource();
    const sel = ed.editor.getSelection();
    const a = ed.editor.getOffsetAt(sel.start), b = ed.editor.getOffsetAt(sel.end);
    const s = Math.min(a, b), e = Math.max(a, b);
    let ws = s, we = s;
    while (ws > 0 && /[\wÀ-￿]/.test(text[ws - 1])) ws--;
    while (we < text.length && /[\wÀ-￿]/.test(text[we])) we++;
    return { path: ed.path, text, start: indexToByte(text, s), end: indexToByte(text, e), word: text.slice(ws, we) };
  }

  private async call(method: string, title: string, extra: Record<string, unknown>): Promise<void> {
    const st = this.editorState();
    if (!st) return;
    clear(this.preview, loadingState('Calculando el cambio…'));
    try {
      const req = await analysisRequest(this.ctx, st.path);
      req.files[st.path] = st.text;
      const res = await this.ctx.analysis.call<RefactorResult>(method, { ...req, start: st.start, end: st.end, ...extra });
      this.showPreview(title, res);
    } catch (e) {
      const err = e as EngineError;
      clear(this.preview, h('div', { class: `godev-note ${err.refused ? 'godev-note--warn' : 'godev-note--error'}` }, h('strong', null, err.refused ? 'No se aplica: ' : 'Error: '), err.message), button('Volver', () => this.idle(), { kind: 'ghost' }));
      if (!err.refused) logDiagnostic('Smart Refactor', err.message, e);
    }
  }

  private showPreview(title: string, res: RefactorResult): void {
    if (!res.changes?.length) {
      clear(this.preview, h('div', { class: 'godev-note' }, res.summary || 'No hay nada que cambiar.'), button('Volver', () => this.idle(), { kind: 'ghost' }));
      return;
    }
    clear(this.preview,
      h('div', { class: 'godev-preview__head' }, h('h3', { class: 'godev-card__title' }, title), badge(`${res.changes.length} archivo${res.changes.length > 1 ? 's' : ''}`, 'info')),
      h('p', null, res.summary),
      diffView(res.changes),
      h('div', { class: 'godev-actions' }, button('Aplicar', () => void this.apply(res), { kind: 'primary' }), button('Cancelar', () => this.idle(), { kind: 'ghost' })));
  }

  private async apply(res: RefactorResult): Promise<void> {
    for (const c of res.changes) {
      if ((await readText(this.ctx, c.file)) !== c.before) {
        notifyError('Smart Refactor', `${c.file} cambió desde la vista previa; vuelve a calcular el cambio`);
        return;
      }
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    try {
      for (const c of res.changes) {
        const copy = join(join(BACKUPS, stamp), c.file);
        await ensureDir(this.ctx, copy.slice(0, copy.lastIndexOf('/')));
        await this.ctx.contents.save(copy, { type: 'file', format: 'text', content: c.before });
      }
    } catch (e) {
      notifyError('Smart Refactor', 'no se pudo guardar la copia de seguridad; no se cambió nada', e);
      return;
    }
    for (const c of res.changes) await writeText(this.ctx, c.file, c.after);
    notifySuccess(`${res.summary}. Copia en ${BACKUPS}/${stamp}`);
    this.idle();
    void this.listBackups();
  }

  private async rename(): Promise<void> {
    const st = this.editorState();
    if (!st) return;
    const name = input(st.word);
    const v = await form('Renombrar', h('div', { class: 'godev-form' }, field(`Nuevo nombre para «${st.word || '?'}»`, name, 'Se cambian solo las referencias a este símbolo, no el texto igual')), 'Ver cambio', () => ({ name: name.value.trim() }));
    if (v) await this.call('rename', 'Renombrar', { newName: v.name });
  }

  private simple(method: string, title: string): Promise<void> { return this.call(method, title, {}); }

  private async extract(method: string, what: string): Promise<void> {
    const st = this.editorState();
    if (!st) return;
    if (st.start === st.end) { notifyError('Smart Refactor', `selecciona la expresión que quieres convertir en ${what}`); return; }
    const name = input(what === 'variable' ? 'v' : 'c');
    const v = await form(`Extraer ${what}`, h('div', { class: 'godev-form' }, field(`Nombre de la ${what}`, name)), 'Ver cambio', () => ({ name: name.value.trim() }));
    if (v) await this.call(method, `Extraer ${what}`, { newName: v.name });
  }

  private async implement(): Promise<void> {
    const st = this.editorState();
    if (!st) return;
    const type = input(/^[A-Z]/.test(st.word) ? st.word : '', { placeholder: 'ej. Archivo' });
    const iface = input('', { placeholder: 'ej. io.Reader, fmt.Stringer, Forma' });
    const v = await form('Implementar interfaz', h('div', { class: 'godev-form' }, field('Tipo', type), field('Interfaz', iface, 'De la biblioteca estándar o del paquete')), 'Ver cambio', () => ({ type: type.value.trim(), iface: iface.value.trim() }));
    if (v) await this.call('implementInterface', 'Implementar interfaz', v);
  }

  private async extractIface(): Promise<void> {
    const st = this.editorState();
    if (!st) return;
    const type = input(/^[A-Z]/.test(st.word) ? st.word : '', { placeholder: 'ej. Archivo' });
    const name = input('', { placeholder: 'ej. Lector' });
    const v = await form('Extraer interfaz', h('div', { class: 'godev-form' }, field('Tipo', type), field('Nombre de la interfaz', name)), 'Ver cambio', () => ({ type: type.value.trim(), newName: name.value.trim() }));
    if (v) await this.call('extractInterface', 'Extraer interfaz', v);
  }

  private async listBackups(): Promise<void> {
    clear(this.backups, h('h3', { class: 'godev-card__title' }, 'Copias recuperables'));
    let stamps: string[] = [];
    try {
      const m = await this.ctx.contents.get(BACKUPS, { content: true });
      stamps = ((m.content as { name: string; type: string }[]) ?? []).filter(i => i.type === 'directory').map(i => i.name).sort().reverse().slice(0, 15);
    } catch { /* none yet */ }
    if (!stamps.length) { this.backups.append(h('p', { class: 'godev-muted' }, 'Aún no hay copias. Cada refactorización aplicada guarda aquí los archivos tal como estaban.')); return; }
    this.backups.append(h('ul', { class: 'godev-list' }, ...stamps.map(s => h('li', { class: 'godev-row' }, h('code', null, s), button('Restaurar', () => void this.restore(s), { kind: 'ghost' })))));
  }

  private async restore(stamp: string): Promise<void> {
    const root = join(BACKUPS, stamp);
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      const m = await this.ctx.contents.get(dir, { content: true });
      for (const i of (m.content as { path: string; type: string }[]) ?? []) i.type === 'directory' ? await walk(i.path) : files.push(i.path);
    };
    await walk(root);
    const targets = files.map(f => f.slice(root.length + 1));
    if (!(await confirm('Restaurar copia', h('div', null, h('p', null, 'Se reemplazarán estos archivos por su versión de la copia:'), h('ul', null, ...targets.map(t => h('li', null, h('code', null, t))))), 'Restaurar', true))) return;
    for (let i = 0; i < files.length; i++) await writeText(this.ctx, targets[i], await readText(this.ctx, files[i]));
    notifySuccess(`Restaurados ${files.length} archivos de ${stamp}`);
  }
}
