// The JupyterLab side of Vim Motion Studio: which document an editor belongs to (file editors and notebook cells, through the
// official trackers), line-number options on the real editor (CodeMirrorEditor.setOption), commands, notifications.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { Notification } from '@jupyterlab/apputils';
import type { CodeMirrorEditor } from '@jupyterlab/codemirror';
import type { IEditorTracker } from '@jupyterlab/fileeditor';
import type { INotebookTracker } from '@jupyterlab/notebook';
import type { EditorView } from '@codemirror/view';
import type { Host } from '../core/vimEngine';
import type { ViewRegistry } from './codemirror';

export interface Owner { editor: CodeMirrorEditor; path: string; kind: 'file' | 'notebook'; }

export class Editors {
  /** per-view :set relativenumber / number overrides */
  readonly relative = new Map<EditorView, boolean>();
  private savedNumbers = new Map<EditorView, boolean>();

  constructor(private files: IEditorTracker | null, private notebooks: INotebookTracker | null) {}

  ownerOf(view: EditorView): Owner | null {
    let found: Owner | null = null;
    this.files?.forEach(w => {
      const ed = w.content.editor as unknown as CodeMirrorEditor;
      if (!found && ed.editor === view) found = { editor: ed, path: w.context.path, kind: 'file' };
    });
    if (found) return found;
    this.notebooks?.forEach(panel => {
      if (found) return;
      for (const cell of panel.content.widgets) {
        const ed = cell.editor as unknown as CodeMirrorEditor | null;
        if (ed && ed.editor === view) { found = { editor: ed, path: panel.context.path, kind: 'notebook' }; break; }
      }
    });
    return found;
  }

  /** Turns the JupyterLab line-number gutter off while relative numbers are shown, and restores it after. */
  syncNumbers(view: EditorView, relative: boolean): void {
    const o = this.ownerOf(view);
    if (!o) return;
    if (relative) {
      if (!this.savedNumbers.has(view)) this.savedNumbers.set(view, !!o.editor.getOption('lineNumbers'));
      if (o.editor.getOption('lineNumbers')) o.editor.setOption('lineNumbers', false);
    } else if (this.savedNumbers.has(view)) {
      o.editor.setOption('lineNumbers', this.savedNumbers.get(view)!);
      this.savedNumbers.delete(view);
    }
  }

  forget(view: EditorView): void { this.relative.delete(view); this.savedNumbers.delete(view); }
}

export function makeHost(app: JupyterFrontEnd, editors: Editors, registry: ViewRegistry, globalRelative: () => boolean): Host {
  return {
    run: (command, args) => app.commands.execute(command, args as never),
    has: command => app.commands.hasCommand(command),
    notify: (kind, message) => {
      if (kind === 'error') Notification.error(message, { autoClose: 6000 });
      else if (kind === 'warning') Notification.warning(message, { autoClose: 6000 });
      else Notification.info(message, { autoClose: 4000 });
    },
    setLineNumbers: (view, absolute, relative) => {
      const o = editors.ownerOf(view);
      if (absolute !== null) {
        editors.relative.set(view, false);
        registry.applyOne(view);
        o?.editor.setOption('lineNumbers', absolute);
      }
      if (relative !== null) {
        editors.relative.set(view, relative);
        registry.applyOne(view);
      }
    },
    undo: view => { const o = editors.ownerOf(view); if (!o) return false; o.editor.undo(); return true; },
    redo: view => { const o = editors.ownerOf(view); if (!o) return false; o.editor.redo(); return true; },
    endUndoStep: view => {
      const o = editors.ownerOf(view);
      const um = (o?.editor.model.sharedModel as unknown as { undoManager?: { stopCapturing(): void } | null } | undefined)?.undoManager;
      um?.stopCapturing();
    },
    getLineNumbers: view => {
      const o = editors.ownerOf(view);
      const rel = editors.relative.get(view) ?? globalRelative();
      return { absolute: !!o?.editor.getOption('lineNumbers') || rel, relative: rel };
    },
  };
}
