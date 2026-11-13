// The one Vim engine of the page: @replit/codemirror-vim (MIT), configured once. This module adds what JupyterLab needs on top:
// Ex commands wired to JupyterLab's own commands, the macro guard, :set number / relativenumber on the real editor, custom
// mappings with <leader>, and the Go Dev Studio commands. Editing, motions, operators, registers, macros, search and :s are the
// engine's — not re-implemented here.
import { CodeMirror, Vim, getCM } from '@replit/codemirror-vim';
import type { EditorView } from '@codemirror/view';
import { MacroGuard, MacroLimitError } from './macroManager';
import { expandLeader, safeRhs, validKeys } from '../settings/keymapParser';
import type { Mapping, VimSettings } from '../settings/defaults';
import { EX_COMMANDS, GO_COMMANDS } from '../commands/exCommands';

/** What the engine needs from JupyterLab (implemented in integrations/jupyterlab.ts). */
export interface Host {
  run(command: string, args?: Record<string, unknown>): Promise<unknown>;
  has(command: string): boolean;
  notify(kind: 'info' | 'warning' | 'error', message: string): void;
  /** :set number / relativenumber on the editor that owns this view */
  setLineNumbers(view: EditorView, absolute: boolean | null, relative: boolean | null): void;
  getLineNumbers(view: EditorView): { absolute: boolean; relative: boolean };
  /** the editor's own history (JupyterLab's shared-model undo manager); false when the view has no JupyterLab owner */
  undo(view: EditorView): boolean;
  redo(view: EditorView): boolean;
  /** closes the current undo step, so each Vim command is undone on its own */
  endUndoStep(view: EditorView): void;
}

type CM = NonNullable<ReturnType<typeof getCM>> & { cm6?: EditorView; state: { vim?: Record<string, unknown> } };

export const guard = new MacroGuard(10000, true);
let host: Host | null = null;
let settings: VimSettings | null = null;
let installed: Array<{ keys: string; mode: string }> = [];
let mappingProblems: Array<{ mapping: Mapping; reason: string }> = [];
let ready = false;
let spaceFreed = false;
let afterKey: () => void = () => undefined;
let afterKeyQueued = false;

/** Called (once per task) after keys the user typed: recording state and registers can change without a mode event. */
export function onAfterKey(fn: () => void): void { afterKey = fn; }

export function isPlayingMacro(): boolean {
  try { return !!Vim.getVimGlobalState_().macroModeState.isPlaying; } catch { return false; }
}

function viewOf(cm: CM): EditorView | null { return (cm as unknown as { cm6?: EditorView }).cm6 ?? null; }

/** Runs a JupyterLab command for Vim, refusing it while a macro plays (macros must not trigger app-level actions). */
async function runCommand(id: string, label: string, args?: Record<string, unknown>): Promise<void> {
  if (!host) return;
  if (isPlayingMacro()) { host.notify('warning', `${label}: no se ejecuta desde una macro`); return; }
  if (!host.has(id)) {
    host.notify('warning', id.startsWith('godev:') ? `${label}: Go Dev Studio no está instalado en este Jupyter` : `${label}: el comando «${id}» no está disponible aquí`);
    return;
  }
  try { await host.run(id, args); } catch (e) { host.notify('error', `${label}: ${(e as Error).message}`); }
}

/** Ex commands other extensions registered through the `vim-studio:define-ex` command (e.g. Container Network Studio's :CniDesigner). */
export const EXTERNAL_EX = new Map<string, { command: string; label: string }>();

/**
 * Registers `:Name` to run a JupyterLab command of another extension. Only names like CniDesigner (a capital letter, then letters
 * and digits) and command ids like `cns:designer` are accepted; the command is run with runCommand, so macros cannot trigger it and
 * a missing command is reported instead of failing silently.
 */
export function defineExternalEx(name: string, command: string, label: string): string | null {
  if (!/^[A-Z][A-Za-z0-9]{2,31}$/.test(name)) return 'nombre de comando Ex no válido';
  if (!/^[a-z0-9-]+:[a-z0-9-]+$/.test(command)) return 'id de comando no válido';
  if (EX_COMMANDS.some(c => c.name.toLowerCase() === name.toLowerCase()) || GO_COMMANDS.some(g => g.name === name)) return 'ese nombre ya lo usa Vim Motion Studio';
  EXTERNAL_EX.set(name, { command, label: String(label || command).slice(0, 80) });
  Vim.defineEx(name, name, () => void runCommand(command, ':' + name));
  return null;
}

/** Installs everything that is global to the engine. Idempotent. */
export function installEngine(h: Host): void {
  host = h;
  if (ready) return;
  ready = true;

  // macro guard: every key passes here (user, mapping, macro replay)
  const original = Vim.handleKey;
  (Vim as unknown as { handleKey: typeof Vim.handleKey }).handleKey = function (this: unknown, cm, key, origin) {
    if (origin !== 'macro') {
      if (origin !== 'mapping') guard.userKey();
      const vim = (cm as CM).state.vim as { insertMode?: boolean; visualMode?: boolean; inputState?: { keyBuffer?: string[]; operator?: string } } | undefined;
      if (!guard.enabled && origin === 'user' && (key === 'q' || key === '@') && vim && !vim.insertMode && !(vim.inputState?.keyBuffer?.length) && !vim.inputState?.operator
        && !Vim.getVimGlobalState_().macroModeState.isRecording) {
        host?.notify('info', 'Las macros están desactivadas (Vim Motion Studio → Configuración)');
        return true;
      }
      if (!afterKeyQueued) { afterKeyQueued = true; setTimeout(() => { afterKeyQueued = false; afterKey(); }, 0); }
      try {
        return original.call(this, cm, key, origin);
      } catch (e) {
        if (e instanceof MacroLimitError) {
          Vim.getVimGlobalState_().macroModeState.isPlaying = false;
          host?.notify('warning', 'Macro: ' + e.message);
          return true;
        }
        throw e;
      }
    }
    guard.macroKey(key);
    return original.call(this, cm, key, origin);
  };

  // u / Ctrl+R / :undo / :redo use the editor's own history (JupyterLab keeps it in the shared model, not in CodeMirror)
  const commands = (CodeMirror as unknown as { commands: Record<string, (cm: unknown) => void> }).commands;
  const undo0 = commands.undo, redo0 = commands.redo;
  commands.undo = cm => { const v = viewOf(cm as CM); if (!(v && host?.undo(v))) undo0(cm); };
  commands.redo = cm => { const v = viewOf(cm as CM); if (!(v && host?.redo(v))) redo0(cm); };

  // :set number / :set relativenumber (and nu / rnu) act on the real JupyterLab editor
  const numberOption = (relative: boolean) => (value: unknown, cm?: unknown): unknown => {
    const view = cm ? viewOf(cm as CM) : null;
    if (!view || !host) return undefined; // global scope call: nothing to do
    if (value === undefined) { const cur = host.getLineNumbers(view); return relative ? cur.relative : cur.absolute; }
    if (relative) host.setLineNumbers(view, null, !!value); else host.setLineNumbers(view, !!value, null);
    return undefined;
  };
  Vim.defineOption('number', undefined, 'boolean', ['nu'], numberOption(false));
  Vim.defineOption('relativenumber', undefined, 'boolean', ['rnu'], numberOption(true));

  // Ex commands that map to JupyterLab's own commands (save, close, open, tabs) — see commands/exCommands.ts
  for (const c of EX_COMMANDS) {
    Vim.defineEx(c.name, c.prefix, (cm: unknown, params: { args?: string[] }) => {
      const arg = (params.args ?? []).join(' ').trim();
      void (async () => {
        if (c.name === 'edit') {
          if (!arg) { host?.notify('info', ':e necesita un archivo, por ejemplo :e notas.md'); return; }
          if (/(^|\/)\.\.(\/|$)|^\//.test(arg)) { host?.notify('warning', ':e solo abre archivos del explorador (sin rutas absolutas ni «..»)'); return; }
          await runCommand('docmanager:open', ':e', { path: arg });
          return;
        }
        for (const step of c.steps) await runCommand(step, ':' + c.name);
      })();
      void cm;
    });
  }
  // :VmsRun <command id> — what command mappings expand to
  Vim.defineEx('VmsRun', 'VmsRun', (_cm: unknown, params: { args?: string[] }) => { const id = (params.args ?? [])[0]; if (id) void runCommand(id, id); });
  // Go Dev Studio commands
  for (const g of GO_COMMANDS) {
    Vim.defineEx(g.name, g.name, () => {
      if (settings && !settings.enableGoStudioCommands) { host?.notify('info', `:${g.name}: los comandos de Go Dev Studio están desactivados en la configuración`); return; }
      void runCommand(g.command, ':' + g.name);
    });
  }
}

/** Applies settings that live in the engine: macro guard and mappings. Returns the mappings it could not install. */
export function configureEngine(s: VimSettings): Array<{ mapping: Mapping; reason: string }> {
  settings = s;
  guard.limit = s.macroKeyLimit;
  guard.enabled = s.enableMacros;
  for (const m of installed) { try { Vim.unmap(m.keys, m.mode); } catch { /* already gone */ } }
  installed = [];
  // The engine maps a bare <Space> to «l» and a full match wins over a longer one, so <Space>-leader mappings could never
  // complete: with Space as leader that default is removed (as is usual in Vim), and put back when another leader is chosen.
  if (s.leaderKey === 'Space' && !spaceFreed) { Vim.unmap('<Space>', undefined as never); spaceFreed = true; }
  else if (s.leaderKey !== 'Space' && spaceFreed) { Vim.noremap('<Space>', 'l', undefined as never); spaceFreed = false; }
  mappingProblems = [];
  for (const m of s.mappings) {
    if (m.action === 'command' && m.target.startsWith('godev:') && !s.enableGoStudioCommands) continue;
    const keys = expandLeader(m.keys, s.leaderKey);
    if (!validKeys(keys)) { mappingProblems.push({ mapping: m, reason: 'teclas no válidas' }); continue; }
    if (m.action === 'command') {
      if (!/^[\w.-]+:[\w.:-]+$/.test(m.target)) { mappingProblems.push({ mapping: m, reason: 'identificador de comando no válido' }); continue; }
      Vim.map(keys, `:VmsRun ${m.target}<CR>`, m.mode);
    } else {
      const rhs = expandLeader(m.target, s.leaderKey);
      if (!validKeys(rhs) || !safeRhs(rhs)) { mappingProblems.push({ mapping: m, reason: 'el destino no es seguro o no es válido' }); continue; }
      m.recursive ? Vim.map(keys, rhs, m.mode) : Vim.noremap(keys, rhs, m.mode);
    }
    installed.push({ keys, mode: m.mode });
  }
  return mappingProblems;
}

/** Registers a-z, ", 0-9, ., :, / and - with their contents, for the panel. */
export function registerSnapshot(): Array<{ name: string; text: string; linewise: boolean; macro: boolean }> {
  const rc = Vim.getRegisterController();
  const names = ['"', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '-', '.', ':', '/', ...'abcdefghijklmnopqrstuvwxyz'];
  const out: Array<{ name: string; text: string; linewise: boolean; macro: boolean }> = [];
  for (const n of names) {
    let reg: { toString(): string; linewise: boolean; keyBuffer?: string[]; insertModeChanges?: Array<{ changes: string[] }> } | undefined;
    try { reg = rc.getRegister(n) as unknown as typeof reg; } catch { continue; }
    if (!reg) continue;
    // a recorded macro: its keys are the register's text, what was typed in INSERT is kept apart (insertModeChanges)
    const typed = (reg.insertModeChanges ?? []).map(c => c.changes.join('')).filter(Boolean);
    const keys = reg.toString();
    const text = typed.length ? `${keys} · texto insertado: ${typed.join(' | ')}` : keys;
    if (text) out.push({ name: n, text, linewise: !!reg.linewise, macro: typed.length > 0 });
  }
  return out;
}

export function macroState(): { recording: boolean; register?: string; playing: boolean } {
  const m = Vim.getVimGlobalState_().macroModeState as unknown as { isRecording: boolean; latestRegister?: string; isPlaying: boolean };
  return { recording: m.isRecording, register: m.latestRegister, playing: m.isPlaying };
}

export { Vim, getCM };
