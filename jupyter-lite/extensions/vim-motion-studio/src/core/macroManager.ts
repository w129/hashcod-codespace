// Guards macro playback. The engine (@replit/codemirror-vim) records (qa … q) and plays (@a, @@) macros itself; every key it
// replays goes through Vim.handleKey with origin «macro». MacroGuard counts them: a run is stopped when it replays more keys
// than the limit or nests @ deeper than MAX_DEPTH (e.g. «qa@aq» then «@a», which would never end), and macros can be
// switched off entirely. While a macro plays, commands that act on JupyterLab (save, close, open tools) are refused.

export class MacroLimitError extends Error {}

export const MAX_DEPTH = 50;

export class MacroGuard {
  private keys = 0;
  private depth = 0;
  constructor(public limit: number, public enabled = true) {}

  /** A key typed by the user (or produced by a mapping) starts a new count. */
  userKey(): void { this.keys = 0; this.depth = 0; }

  /** A key replayed by a macro; throws when the run must stop. */
  macroKey(key: string): void {
    if (!this.enabled) throw new MacroLimitError('las macros están desactivadas en la configuración');
    if (key === '@' && ++this.depth > MAX_DEPTH) throw new MacroLimitError(`la macro se llama a sí misma más de ${MAX_DEPTH} veces; se detuvo`);
    if (++this.keys > this.limit) throw new MacroLimitError(`la macro superó ${this.limit} teclas; se detuvo`);
  }

  get replayed(): number { return this.keys; }
}
