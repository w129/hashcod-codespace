// Vim in every CodeMirror editor JupyterLab creates (file editors and notebook cells), through JupyterLab's public
// IEditorExtensionRegistry — the editor itself is not replaced. Each view gets two compartments: the Vim engine and relative
// line numbers. Turning Vim on or off reconfigures the compartments of the live views at once. A tiny view plugin, outside the
// compartments, tracks each view's lifetime: listeners are removed when the editor is destroyed, so they never pile up.
import { Compartment, Prec, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, lineNumbers } from '@codemirror/view';
import { vim, getCM, Vim } from '@replit/codemirror-vim';
import { modeOfEvent, modeOf, type ModeLabel } from '../core/modeController';

const vimCompartment = new Compartment();
const relCompartment = new Compartment();

interface Tracked { view: EditorView; vimOn: boolean; relOn: boolean; mode: ModeLabel; detach: () => void; }

/** Relative numbers like Vim: the cursor line shows its absolute number, the others their distance to it. */
const relativeGutter: Extension = lineNumbers({
  formatNumber: (n, state) => {
    const cur = state.doc.lineAt(state.selection.main.head).number;
    return n === cur ? String(n) : String(Math.abs(cur - n));
  },
});
// the gutter only re-renders on some updates: refresh it when the cursor moves to another line
const relativeRefresh = EditorView.updateListener.of(u => {
  if (!u.selectionSet) return;
  const a = u.startState.doc.lineAt(u.startState.selection.main.head).number;
  const b = u.state.doc.lineAt(u.state.selection.main.head).number;
  if (a !== b) u.view.requestMeasure({ read: () => null, write: () => u.view.dispatch({}) });
});

export class ViewRegistry {
  private views = new Map<EditorView, Tracked>();
  private focused: EditorView | null = null;
  /** decides, per view, whether Vim and relative numbers are on */
  decide: (view: EditorView) => { vim: boolean; relative: boolean; insert?: boolean } = () => ({ vim: false, relative: false });
  onMode: (view: EditorView, mode: ModeLabel) => void = () => undefined;
  onFocus: (view: EditorView | null) => void = () => undefined;
  onChange: () => void = () => undefined;
  /** called after each Vim command and when INSERT ends: one undo step per Vim command */
  onCommandDone: (view: EditorView) => void = () => undefined;

  /** The extension JupyterLab adds to every new editor. */
  extension(): Extension {
    const registry = this;
    const tracker = ViewPlugin.define(view => {
      // configure after construction (dispatching inside a plugin constructor is not allowed)
      queueMicrotask(() => registry.attach(view));
      return { destroy: () => registry.detach(view) };
    }, {
      eventHandlers: {
        focus: (_e, view) => { registry.focused = view; registry.onFocus(view); registry.emit(view); },
      },
    });
    return [tracker, vimCompartment.of([]), relCompartment.of([])];
  }

  get count(): number { return this.views.size; }
  get current(): EditorView | null { return this.focused && this.views.has(this.focused) ? this.focused : null; }
  all(): EditorView[] { return [...this.views.keys()]; }

  private attach(view: EditorView): void {
    if (this.views.has(view)) return;
    const t: Tracked = { view, vimOn: false, relOn: false, mode: 'OFF', detach: () => undefined };
    this.views.set(view, t);
    this.apply(t);
    this.onChange();
  }

  private detach(view: EditorView): void {
    const t = this.views.get(view);
    if (!t) return;
    t.detach();
    this.views.delete(view);
    if (this.focused === view) { this.focused = null; this.onFocus(null); }
    this.onChange();
  }

  /** Re-applies the decision to every live view (settings changed, Vim toggled). */
  applyAll(): void { for (const t of this.views.values()) this.apply(t); }

  /** Re-applies the decision to one view (:set relativenumber on that editor). */
  applyOne(view: EditorView): void { const t = this.views.get(view); if (t) this.apply(t); }

  private apply(t: Tracked): void {
    const want = this.decide(t.view);
    const effects = [];
    if (want.vim !== t.vimOn) {
      effects.push(vimCompartment.reconfigure(want.vim ? Prec.highest(vim()) : []));
    }
    if (want.relative !== t.relOn) effects.push(relCompartment.reconfigure(want.relative ? [relativeGutter, relativeRefresh] : []));
    if (!effects.length) return;
    t.view.dispatch({ effects });
    if (want.vim !== t.vimOn) {
      t.detach();
      t.detach = () => undefined;
      t.vimOn = want.vim;
      t.mode = want.vim ? modeOf((getCM(t.view) as unknown as { state: { vim?: Record<string, boolean> } } | null)?.state.vim ?? null, false) : 'OFF';
      if (want.vim) {
        const cm = getCM(t.view);
        if (cm) {
          const handler = (e: { mode: string; subMode?: string }) => {
            if (t.mode === 'INSERT' || t.mode === 'REPLACE') this.onCommandDone(t.view);
            t.mode = modeOfEvent(e);
            this.onMode(t.view, t.mode);
          };
          // a command that ends in INSERT (cw, ciw, o…) and the text typed after it are one undo step, as in Vim
          const done = () => { if (t.mode !== 'INSERT' && t.mode !== 'REPLACE') this.onCommandDone(t.view); this.emit(t.view); };
          cm.on('vim-mode-change', handler);
          cm.on('vim-command-done', done);
          t.detach = () => { cm.off('vim-mode-change', handler); cm.off('vim-command-done', done); };
          // «Empezar en modo INSERTAR» (default): a file opens ready to type; Esc goes to NORMAL as always
          if ((want as { insert?: boolean }).insert) Vim.handleKey(cm as never, 'i', 'mapping');
        }
      }
    }
    t.relOn = want.relative;
    if (this.focused === t.view) this.emit(t.view);
  }

  /** Current mode of a view, as the engine last announced it (vim-mode-change). */
  modeOf(view: EditorView | null): ModeLabel {
    const t = view ? this.views.get(view) : undefined;
    return t && t.vimOn ? t.mode : 'OFF';
  }

  isVimOn(view: EditorView): boolean { return !!this.views.get(view)?.vimOn; }

  private emit(view: EditorView): void { this.onMode(view, this.modeOf(view)); }
}
