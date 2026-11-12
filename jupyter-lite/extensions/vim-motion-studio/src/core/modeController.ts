// The Vim mode of an editor as the status bar shows it, read from the engine's own state (never guessed from key presses).

export type ModeLabel = 'NORMAL' | 'INSERT' | 'REPLACE' | 'VISUAL' | 'VISUAL LINE' | 'VISUAL BLOCK' | 'OFF';

export interface VimStateLike { insertMode?: boolean; visualMode?: boolean; visualLine?: boolean; visualBlock?: boolean; }

/** Mode from cm.state.vim (+ overwrite flag for REPLACE). */
export function modeOf(vim: VimStateLike | undefined | null, overwrite: boolean): ModeLabel {
  if (!vim) return 'OFF';
  if (vim.insertMode) return overwrite ? 'REPLACE' : 'INSERT';
  if (vim.visualMode) return vim.visualBlock ? 'VISUAL BLOCK' : vim.visualLine ? 'VISUAL LINE' : 'VISUAL';
  return 'NORMAL';
}

/** Mode from a «vim-mode-change» event. */
export function modeOfEvent(e: { mode: string; subMode?: string }): ModeLabel {
  switch (e.mode) {
    case 'insert': return 'INSERT';
    case 'replace': return 'REPLACE';
    case 'visual': return e.subMode === 'linewise' ? 'VISUAL LINE' : e.subMode === 'blockwise' ? 'VISUAL BLOCK' : 'VISUAL';
    default: return 'NORMAL';
  }
}
