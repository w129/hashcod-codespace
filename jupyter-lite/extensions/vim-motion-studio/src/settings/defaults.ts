// Settings of Vim Motion Studio. Persisted with JupyterLab's setting registry (schema/plugin.json) — never in files the
// extension reads on its own. These defaults mirror the schema and are what «Restaurar valores por defecto» brings back.

export type VimContext = 'normal' | 'insert' | 'visual';

/** A custom mapping: keys → other keys (like nnoremap) or → a registered JupyterLab command. */
export interface Mapping { mode: VimContext; keys: string; action: 'keys' | 'command'; target: string; recursive?: boolean; }

export interface VimSettings {
  enabled: boolean;
  showModeIndicator: boolean;
  startInInsert: boolean;
  relativeLineNumbers: boolean;
  leaderKey: 'Space' | ',' | '\\' | ';';
  enableMacros: boolean;
  macroKeyLimit: number;
  enableGoStudioCommands: boolean;
  substitutePreviewThreshold: number;
  launcherAction: 'panel' | 'toggle';
  /** file extension (".go", ".ipynb" for notebook cells…) → Vim on/off; missing = on */
  languages: Record<string, boolean>;
  mappings: Mapping[];
  /** the last imported .vimrc text (safe subset, see keymapParser) */
  vimrc: string;
}

/** Leader-based navigation, always editable in the panel. Targets are stable command ids; missing ones are reported, not faked. */
export const DEFAULT_MAPPINGS: Mapping[] = [
  { mode: 'normal', keys: '<leader>p', action: 'command', target: 'apputils:activate-command-palette' },
  { mode: 'normal', keys: '<leader>l', action: 'command', target: 'launcher:create' },
  { mode: 'normal', keys: '<leader>b', action: 'command', target: 'filebrowser:activate' },
  { mode: 'normal', keys: 'gt', action: 'command', target: 'application:activate-next-tab' },
  { mode: 'normal', keys: 'gT', action: 'command', target: 'application:activate-previous-tab' },
  { mode: 'normal', keys: '<leader>gc', action: 'command', target: 'godev:file-creator' },
  { mode: 'normal', keys: '<leader>gi', action: 'command', target: 'godev:inspector' },
  { mode: 'normal', keys: '<leader>gs', action: 'command', target: 'godev:completion' },
  { mode: 'normal', keys: '<leader>gr', action: 'command', target: 'godev:refactor' },
  { mode: 'normal', keys: '<leader>gt', action: 'command', target: 'godev:test-lab' },
  { mode: 'normal', keys: '<leader>gd', action: 'command', target: 'godev:debugger' },
  { mode: 'normal', keys: '<leader>gm', action: 'command', target: 'godev:modules' },
  { mode: 'normal', keys: '<leader>gb', action: 'command', target: 'godev:database' },
];

export const DEFAULTS: VimSettings = {
  enabled: false,
  showModeIndicator: true,
  startInInsert: true,
  relativeLineNumbers: false,
  leaderKey: 'Space',
  enableMacros: true,
  macroKeyLimit: 10000,
  enableGoStudioCommands: true,
  substitutePreviewThreshold: 20,
  launcherAction: 'panel',
  languages: {},
  mappings: DEFAULT_MAPPINGS,
  vimrc: '',
};

/** Supported file types: Vim edits text; it says nothing about running the language. */
export const LANGUAGES: Array<[string, string]> = [
  ['.go', 'Go'], ['.py', 'Python'], ['.ts', 'TypeScript'], ['.tsx', 'TypeScript (JSX)'], ['.js', 'JavaScript'], ['.jsx', 'JavaScript (JSX)'],
  ['.yaml', 'YAML'], ['.yml', 'YAML'], ['.coffee', 'CoffeeScript'], ['.dua', 'Dua (solo texto)'], ['.json', 'JSON'], ['.sql', 'SQL'],
  ['.md', 'Markdown'], ['.ipynb', 'Celdas de notebooks'],
];

/** Merges stored values over the defaults, dropping anything malformed. */
export function normalize(raw: Partial<VimSettings> | null | undefined): VimSettings {
  const s: VimSettings = { ...DEFAULTS, ...(raw ?? {}) };
  if (!['Space', ',', '\\', ';'].includes(s.leaderKey)) s.leaderKey = 'Space';
  s.macroKeyLimit = Math.min(100000, Math.max(100, Math.floor(Number(s.macroKeyLimit) || DEFAULTS.macroKeyLimit)));
  s.substitutePreviewThreshold = Math.min(10000, Math.max(1, Math.floor(Number(s.substitutePreviewThreshold) || DEFAULTS.substitutePreviewThreshold)));
  if (!Array.isArray(s.mappings)) s.mappings = DEFAULT_MAPPINGS;
  s.mappings = s.mappings.filter(m => m && ['normal', 'insert', 'visual'].includes(m.mode) && typeof m.keys === 'string' && m.keys.length > 0 && m.keys.length <= 40
    && (m.action === 'keys' || m.action === 'command') && typeof m.target === 'string' && m.target.length > 0 && m.target.length <= 200);
  if (typeof s.languages !== 'object' || s.languages === null || Array.isArray(s.languages)) s.languages = {};
  if (typeof s.vimrc !== 'string') s.vimrc = '';
  return s;
}

/** Whether Vim applies to a file path under these settings (per-extension switches). */
export function enabledFor(s: VimSettings, path: string): boolean {
  if (!s.enabled) return false;
  const m = /(\.[A-Za-z0-9]+)$/.exec(path);
  if (!m) return true;
  return s.languages[m[1].toLowerCase()] !== false;
}
