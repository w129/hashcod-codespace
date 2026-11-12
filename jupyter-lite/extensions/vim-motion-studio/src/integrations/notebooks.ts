// Notebooks have two keyboard levels: command mode (j/k move between cells, a/b insert, …) and edit mode (typing in a cell).
// Vim lives only in edit mode. JupyterLab binds Escape in edit mode to «leave the cell»; with Vim on, a more specific binding takes
// it first: Escape leaves INSERT / VISUAL (staying in the cell); in NORMAL it leaves the cell as usual. Shift+Enter, Ctrl+Enter,
// Ctrl+S and the rest of the notebook shortcuts are untouched.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { CodeMirrorEditor } from '@jupyterlab/codemirror';
import type { INotebookTracker } from '@jupyterlab/notebook';
import { Vim, getCM } from '@replit/codemirror-vim';

export const ESCAPE_COMMAND = 'vim-studio:notebook-escape';

export function setupNotebookEscape(app: JupyterFrontEnd, notebooks: INotebookTracker | null): void {
  if (!notebooks) return;
  app.commands.addCommand(ESCAPE_COMMAND, {
    label: 'Vim: Escape en una celda',
    execute: () => {
      const ed = notebooks.activeCell?.editor as unknown as CodeMirrorEditor | undefined;
      const cm = ed?.editor ? getCM(ed.editor) : null;
      const vim = (cm as unknown as { state: { vim?: { insertMode?: boolean; visualMode?: boolean; inputState?: { keyBuffer?: string[] } } } } | null)?.state.vim;
      if (cm && vim && (vim.insertMode || vim.visualMode || vim.inputState?.keyBuffer?.length)) {
        Vim.handleKey(cm, '<Esc>', 'user');
        return;
      }
      return app.commands.execute('notebook:enter-command-mode');
    },
  });
  // .cm-vimMode is set by the engine on editors where Vim is active: with Vim off, JupyterLab's own binding applies
  app.commands.addKeyBinding({ command: ESCAPE_COMMAND, keys: ['Escape'], selector: '.jp-Notebook.jp-mod-editMode .cm-vimMode' });
}
