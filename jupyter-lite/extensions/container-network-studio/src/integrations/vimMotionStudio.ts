// Optional Vim Motion Studio integration: :CniDesigner, :CniIP, :CniFirewall, :CniMonitor, :CniConfig, :CniSimulate, :CniInspect
// and :CniDiagnostics, registered through Vim Motion Studio's own `vim-studio:define-ex` command. If Vim Motion Studio is not
// installed (or is an older version without that command) nothing happens: the studio works through its interface as always.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { TOOLS } from '../launcher/registerCommands';

export async function registerVimCommands(app: JupyterFrontEnd): Promise<string[]> {
  await app.restored;
  if (!app.commands.hasCommand('vim-studio:define-ex')) return [];
  const done: string[] = [];
  for (const t of TOOLS) {
    try { await app.commands.execute('vim-studio:define-ex', { name: t.vim, command: t.id, label: t.label }); done.push(':' + t.vim); } catch { /* name taken or refused: skip */ }
  }
  return done;
}
