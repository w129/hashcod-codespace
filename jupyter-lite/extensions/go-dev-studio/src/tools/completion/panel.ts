// Smart Completion panel: follows the Go editor's cursor and shows, live, the call signature with its parameter names (tip009),
// the symbol under the cursor with its documentation and declaration, the package's symbols, and the templates available at
// that point (tip005), which insert into the editor with one click.
import { Debouncer } from '@lumino/polling';
import { icons } from '../../launcher/registerIcons';
import type { CompletionResult, Hover, SymbolInfo } from '../../shared/types';
import { ToolPanel, badge, button, clear, emptyState, errorState, h, loadingState } from '../../shared/ui';
import { activeGoEditor, noGoMessage, analysisRequest, byteToIndex, indexToByte, reveal, type ToolContext } from '../../shared/workspace';
import { plainSnippet } from './provider';

export class CompletionPanel extends ToolPanel {
  private sig = h('div', { class: 'godev-card' });
  private hover = h('div', { class: 'godev-card' });
  private symbols = h('div', { class: 'godev-card' });
  private snippets = h('div', { class: 'godev-card' });
  private refresh = new Debouncer(() => this.update(), 250);
  private watched: unknown = null;

  constructor(private ctx: ToolContext) {
    super('godev-completion', 'Smart Completion', 'Autocompletado con go/types: escribe en un archivo .go y usa Tab o Ctrl+Espacio. Aquí ves la firma, la documentación y las plantillas del punto donde está el cursor.', icons.completion);
    this.toolbar.append(
      button('Sugerir aquí', () => this.invoke(), { kind: 'primary', title: 'Abre el autocompletado en el editor' }),
      button('Actualizar', () => void this.update(), { kind: 'ghost' }),
    );
    this.body.append(h('div', { class: 'godev-grid' }, this.sig, this.hover, this.snippets, this.symbols));
    ctx.editors.currentChanged.connect(() => this.track());
    this.track();
  }

  private invoke(): void {
    const ed = activeGoEditor(this.ctx);
    if (!ed) return;
    this.ctx.app.shell.activateById(ed.widget.id);
    ed.editor.focus();
    void this.ctx.app.commands.execute('completer:invoke-file');
  }

  private track(): void {
    const ed = activeGoEditor(this.ctx);
    if (!ed || ed.editor === this.watched) { void this.refresh.invoke(); return; }
    this.watched = ed.editor;
    ed.editor.model.selections.changed.connect(() => void this.refresh.invoke());
    ed.editor.model.sharedModel.changed.connect(() => void this.refresh.invoke());
    void this.refresh.invoke();
  }

  async update(): Promise<void> {
    const ed = activeGoEditor(this.ctx);
    if (!ed) {
      clear(this.body, emptyState('Necesitas un archivo Go', noGoMessage(this.ctx), button('Crear un archivo Go', () => void this.ctx.app.commands.execute('godev:file-creator'), { kind: 'primary' })));
      this.setStatus('sin archivo Go');
      return;
    }
    if (!this.body.contains(this.sig)) clear(this.body, h('div', { class: 'godev-grid' }, this.sig, this.hover, this.snippets, this.symbols));
    if (!this.ctx.analysis.started) clear(this.sig, loadingState('Cargando el motor de Go (una sola vez)…'));
    try {
      const text = ed.editor.model.sharedModel.getSource();
      const req = await analysisRequest(this.ctx, ed.path);
      req.files[ed.path] = text;
      const offset = indexToByte(text, ed.editor.getOffsetAt(ed.editor.getCursorPosition()));
      const [comp, hov, syms] = await Promise.all([
        this.ctx.analysis.call<CompletionResult>('complete', { ...req, offset, limit: 400 }),
        this.ctx.analysis.call<Hover | null>('hover', { ...req, offset }),
        this.ctx.analysis.call<SymbolInfo[]>('symbols', req),
      ]);
      this.renderSignature(comp);
      this.renderHover(hov);
      this.renderSnippets(comp, ed.path, text);
      this.renderSymbols(syms);
      this.setStatus(`${ed.path} · contexto: ${comp.context}${comp.expected ? ' · se espera ' + comp.expected : ''}`, 'ok');
    } catch (e) {
      clear(this.sig, errorState((e as Error).message, () => void this.update()));
      this.setStatus('error', 'error');
    }
  }

  private renderSignature(r: CompletionResult): void {
    const s = r.signature;
    clear(this.sig, h('h3', { class: 'godev-card__title' }, 'Firma de la llamada'));
    if (!s) { this.sig.append(h('p', { class: 'godev-muted' }, 'Coloca el cursor dentro de los paréntesis de una llamada para ver sus parámetros.')); return; }
    const name = s.label.slice(0, s.label.indexOf('('));
    const rest = s.label.slice(s.label.lastIndexOf(')') + 1);
    this.sig.append(h('code', { class: 'godev-signature' }, name + '(', ...s.params.flatMap((p, i) => [i ? ', ' : '', h('span', { class: i === s.active ? 'godev-signature__active' : '' }, p)]), ')' + rest));
    if (s.params[s.active]) this.sig.append(h('p', { class: 'godev-muted' }, 'Parámetro actual: ', h('strong', null, s.params[s.active].split(' ')[0])));
    if (s.doc) this.sig.append(h('p', { class: 'godev-doc' }, s.doc));
  }

  private renderHover(hv: Hover | null): void {
    clear(this.hover, h('h3', { class: 'godev-card__title' }, 'Bajo el cursor'));
    if (!hv) { this.hover.append(h('p', { class: 'godev-muted' }, 'Ningún símbolo en esta posición.')); return; }
    this.hover.append(h('div', { class: 'godev-row' }, badge(hv.kind || 'símbolo', 'info'), h('code', null, hv.signature)));
    if (hv.package) this.hover.append(h('p', { class: 'godev-muted' }, 'Paquete ', h('code', null, hv.package)));
    if (hv.doc) this.hover.append(h('p', { class: 'godev-doc' }, hv.doc));
    if (hv.defFile) this.hover.append(button(`Ir a la declaración (${hv.defFile}:${hv.defLine})`, () => void reveal(this.ctx, hv.defFile!, hv.defLine!, hv.defCol), { kind: 'ghost' }));
  }

  private renderSnippets(r: CompletionResult, path: string, text: string): void {
    clear(this.snippets, h('h3', { class: 'godev-card__title' }, 'Plantillas aquí'));
    const sn = r.items.filter(i => i.kind === 'snippet' || i.kind === 'postfix');
    if (!sn.length) { this.snippets.append(h('p', { class: 'godev-muted' }, 'No hay plantillas para esta posición.')); return; }
    this.snippets.append(h('ul', { class: 'godev-list' }, ...sn.map(it => h('li', null,
      h('button', { class: 'godev-linkbtn', type: 'button', title: plainSnippet(it.insert), on: { click: () => this.insert(path, text, it.from, it.to, plainSnippet(it.insert)) } }, h('code', null, it.label)),
      h('span', { class: 'godev-muted' }, ' ', it.detail ?? '')))));
  }

  private insert(path: string, text: string, fromB: number, toB: number, body: string): void {
    const ed = activeGoEditor(this.ctx);
    if (!ed || ed.path !== path) return;
    const shared = ed.editor.model.sharedModel;
    if (shared.getSource() !== text) { void this.update(); return; }
    const from = byteToIndex(text, fromB), to = byteToIndex(text, toB);
    const lineStart = text.lastIndexOf('\n', from - 1) + 1;
    const indent = /^[\t ]*/.exec(text.slice(lineStart))![0];
    shared.updateSource(from, to, body.replace(/\n/g, '\n' + indent));
    this.ctx.app.shell.activateById(ed.widget.id);
    ed.editor.focus();
  }

  private renderSymbols(syms: SymbolInfo[]): void {
    clear(this.symbols, h('h3', { class: 'godev-card__title' }, `Símbolos del paquete (${syms.length})`));
    if (!syms.length) { this.symbols.append(h('p', { class: 'godev-muted' }, 'El paquete aún no declara nada.')); return; }
    this.symbols.append(h('ul', { class: 'godev-list godev-list--dense' }, ...syms.map(s => h('li', null,
      h('button', { class: 'godev-linkbtn', type: 'button', title: s.doc || s.signature, on: { click: () => void reveal(this.ctx, s.file, s.line) } }, badge(s.kind, s.exported ? 'info' : 'muted'), ' ', h('code', null, s.signature)),
      s.methods?.length ? h('ul', { class: 'godev-list godev-list--nested' }, ...s.methods.map(m => h('li', null, h('button', { class: 'godev-linkbtn', type: 'button', on: { click: () => m.file && void reveal(this.ctx, m.file, m.line) } }, h('code', null, m.signature))))) : null))));
  }
}
