// Ex commands of Vim Motion Studio and the JupyterLab commands they call. Saving and closing go through JupyterLab's own
// commands, so unsaved-changes prompts and permissions behave exactly as in the menus; nothing here can run system commands.

export interface ExCommand { name: string; prefix: string; steps: string[]; help: string; }

export const EX_COMMANDS: ExCommand[] = [
  { name: 'write', prefix: 'w', steps: ['docmanager:save'], help: 'guardar el documento' },
  { name: 'wq', prefix: 'wq', steps: ['docmanager:save', 'application:close'], help: 'guardar y cerrar la pestaña' },
  { name: 'xit', prefix: 'x', steps: ['docmanager:save', 'application:close'], help: 'guardar y cerrar la pestaña' },
  { name: 'quit', prefix: 'q', steps: ['application:close'], help: 'cerrar la pestaña (JupyterLab pregunta si hay cambios sin guardar)' },
  { name: 'edit', prefix: 'e', steps: [], help: 'abrir un archivo del explorador: :e ruta' },
  { name: 'bnext', prefix: 'bn', steps: ['application:activate-next-tab'], help: 'pestaña siguiente' },
  { name: 'bprevious', prefix: 'bp', steps: ['application:activate-previous-tab'], help: 'pestaña anterior' },
];

export interface GoCommand { name: string; command: string; tool: string; }

export const GO_COMMANDS: GoCommand[] = [
  { name: 'GoCreate', command: 'godev:file-creator', tool: 'Go File Creator' },
  { name: 'GoComplete', command: 'godev:completion', tool: 'Smart Completion' },
  { name: 'GoInspect', command: 'godev:inspector', tool: 'Code Inspector' },
  { name: 'GoRefactor', command: 'godev:refactor', tool: 'Smart Refactor' },
  { name: 'GoTest', command: 'godev:test-lab', tool: 'Go Test Lab' },
  { name: 'GoDebug', command: 'godev:debugger', tool: 'Go Debugger' },
  { name: 'GoModules', command: 'godev:modules', tool: 'Go Module Manager' },
  { name: 'GoDatabase', command: 'godev:database', tool: 'Database Explorer' },
];

/** The engine's own Ex commands, listed in the panel's cheat sheet (they are @replit/codemirror-vim's, not ours). */
export const ENGINE_EX = [':s/patrón/reemplazo/[g][c]', ':%s/…', ':g/patrón/comando', ':v/patrón/comando', ':noh', ':set number / nonumber', ':set relativenumber', ':sort', ':normal', ':registers', ':marks', ':delmarks', ':undo', ':redo', ':map / :noremap'];
