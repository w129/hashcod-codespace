// Go Dev Studio connection: its eight tools are JupyterLab commands (godev:*) registered by its own extension. Vim Motion Studio
// only calls them by id — :GoTest, <leader>gt… — and reports when they are missing instead of pretending.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { GO_COMMANDS } from '../commands/exCommands';

export function goStudioStatus(app: JupyterFrontEnd): Array<{ name: string; command: string; tool: string; available: boolean }> {
  return GO_COMMANDS.map(g => ({ ...g, available: app.commands.hasCommand(g.command) }));
}
