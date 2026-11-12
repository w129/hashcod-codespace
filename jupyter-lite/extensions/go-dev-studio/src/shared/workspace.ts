// Files of the Jupyter file browser as the engines need them. An open editor wins over the saved file, so tools see what the
// user is looking at (including unsaved changes). Writes go through the open editor when there is one (undo keeps working).
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { PathExt } from '@jupyterlab/coreutils';
import type { IDocumentManager } from '@jupyterlab/docmanager';
import type { IDocumentWidget } from '@jupyterlab/docregistry';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import type { FileEditor, IEditorTracker } from '@jupyterlab/fileeditor';
import type { Contents } from '@jupyterlab/services';
import type { CodeEditor } from '@jupyterlab/codeeditor';
import type { AnalysisClient } from './apiClient';
import { modulePackages } from './moduleCache';
import type { Packages } from './types';

export interface ToolContext {
  app: JupyterFrontEnd;
  docManager: IDocumentManager;
  browser: IDefaultFileBrowser;
  editors: IEditorTracker;
  analysis: AnalysisClient;
  contents: Contents.IManager;
}

export interface GoEditor { widget: IDocumentWidget<FileEditor>; path: string; editor: CodeEditor.IEditor; }

const MAX_FILES = 400;
const SKIP_DIRS = new Set(['node_modules', '.git', '.ipynb_checkpoints', '.godev', '.godev-backups', 'vendor']);

export function dirOf(path: string): string { const d = PathExt.dirname(path); return d === '.' ? '' : d; }
export function join(dir: string, name: string): string { return dir ? `${dir}/${name}` : name; }

let lastGo: IDocumentWidget<FileEditor> | null = null;

/** Remembers the last .go editor the user was in, so a tool still works when another kind of file is focused. */
export function watchGoEditors(ctx: ToolContext): void {
  const note = () => { const w = ctx.editors.currentWidget; if (w && w.context.path.endsWith('.go')) lastGo = w; };
  ctx.editors.currentChanged.connect(note);
  note();
}

/** The Go editor to work on: the focused one if it is .go, else the last .go editor still open. */
export function activeGoEditor(ctx: ToolContext): GoEditor | null {
  let w = ctx.editors.currentWidget;
  if (!w || !w.context.path.endsWith('.go')) w = lastGo && !lastGo.isDisposed && lastGo.context.path.endsWith('.go') ? lastGo : null;
  if (!w) return null;
  return { widget: w, path: w.context.path, editor: w.content.editor };
}

/** Explains why there is no Go file to work on, naming the file that is focused. */
export function noGoMessage(ctx: ToolContext): string {
  const w = ctx.editors.currentWidget;
  return w ? `El archivo activo es ${PathExt.basename(w.context.path)}: Go Dev Studio trabaja con archivos .go. Abre uno o crea uno nuevo.`
    : 'No hay ningún archivo .go abierto. Abre uno del explorador o crea uno nuevo.';
}

function openModel(ctx: ToolContext, path: string): { getSource(): string; setSource(s: string): void } | null {
  const w = ctx.docManager.findWidget(path) as IDocumentWidget | undefined;
  const model = w?.context?.model as { sharedModel?: { getSource(): string; setSource(s: string): void } } | undefined;
  return model?.sharedModel ?? null;
}

export async function readText(ctx: ToolContext, path: string): Promise<string> {
  const m = openModel(ctx, path);
  if (m) return m.getSource();
  const f = await ctx.contents.get(path, { content: true, format: 'text', type: 'file' });
  return String(f.content ?? '');
}

export async function exists(ctx: ToolContext, path: string): Promise<boolean> {
  try { await ctx.contents.get(path, { content: false }); return true; } catch { return false; }
}

export async function ensureDir(ctx: ToolContext, dir: string): Promise<void> {
  if (!dir) return;
  const parts = dir.split('/');
  let cur = '';
  for (const p of parts) {
    cur = join(cur, p);
    if (await exists(ctx, cur)) continue;
    const made = await ctx.contents.newUntitled({ path: dirOf(cur), type: 'directory' });
    await ctx.contents.rename(made.path, cur);
  }
}

/** Writes a file: into the open editor (and saves it) or straight to the contents manager. */
export async function writeText(ctx: ToolContext, path: string, text: string): Promise<void> {
  const w = ctx.docManager.findWidget(path) as IDocumentWidget | undefined;
  const m = openModel(ctx, path);
  if (w && m) {
    m.setSource(text);
    await w.context.save();
    return;
  }
  await ensureDir(ctx, dirOf(path));
  await ctx.contents.save(path, { type: 'file', format: 'text', content: text });
}

async function listing(ctx: ToolContext, dir: string): Promise<Contents.IModel[]> {
  const m = await ctx.contents.get(dir, { content: true });
  return (m.content as Contents.IModel[]) ?? [];
}

/** The .go files of one folder (one package). */
export async function packageFiles(ctx: ToolContext, dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const item of await listing(ctx, dir)) {
    if (item.type === 'file' && item.name.endsWith('.go')) out[item.path] = await readText(ctx, item.path);
  }
  return out;
}

export interface ModuleRoot { root: string; module: string; goMod: string; goSum: string; }

/** Finds the go.mod at or above dir. */
export async function findModule(ctx: ToolContext, dir: string): Promise<ModuleRoot | null> {
  let d = dir;
  for (;;) {
    const p = join(d, 'go.mod');
    if (await exists(ctx, p)) {
      const goMod = await readText(ctx, p);
      let goSum = '';
      try { goSum = await readText(ctx, join(d, 'go.sum')); } catch { /* no go.sum yet */ }
      const m = /^module\s+("?)([^\s"]+)\1/m.exec(goMod);
      return { root: d, module: m ? m[2] : '', goMod, goSum };
    }
    if (!d) return null;
    d = dirOf(d);
  }
}

/** All .go files (and go.mod) under root, depth-first, bounded. */
export async function moduleFiles(ctx: ToolContext, root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let count = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 8) return;
    for (const item of await listing(ctx, dir)) {
      if (count >= MAX_FILES) return;
      if (item.type === 'directory') {
        if (!SKIP_DIRS.has(item.name) && !item.name.startsWith('.')) await walk(item.path, depth + 1);
      } else if (item.name.endsWith('.go') || item.name === 'go.mod') {
        out[item.path] = await readText(ctx, item.path);
        count++;
      }
    }
  };
  await walk(root, 0);
  return out;
}

/** What the analysis engine needs for one file: its package, the module's other packages and the downloaded dependencies. */
export async function analysisRequest(ctx: ToolContext, file: string): Promise<{ files: Record<string, string>; file: string; modules: Packages }> {
  const dir = dirOf(file);
  const files = await packageFiles(ctx, dir);
  files[file] = await readText(ctx, file);
  const modules: Packages = {};
  const mod = await findModule(ctx, dir);
  if (mod && mod.module) {
    const all = await moduleFiles(ctx, mod.root);
    for (const [p, src] of Object.entries(all)) {
      if (!p.endsWith('.go') || p.endsWith('_test.go') || dirOf(p) === dir) continue;
      const rel = mod.root ? dirOf(p).slice(mod.root.length).replace(/^\//, '') : dirOf(p);
      const imp = rel ? `${mod.module}/${rel}` : mod.module;
      (modules[imp] ??= {})[PathExt.basename(p)] = src;
    }
    Object.assign(modules, await modulePackages(mod.goMod));
  }
  return { files, file, modules };
}

/** What the runner needs for the package in dir: the whole module (or just the folder) and the downloaded dependencies. */
export async function runnerProgram(ctx: ToolContext, dir: string): Promise<{ files: Record<string, string>; dir: string; modules: Packages; module: ModuleRoot | null }> {
  const mod = await findModule(ctx, dir);
  if (mod) {
    const files = await moduleFiles(ctx, mod.root);
    return { files, dir, modules: await modulePackages(mod.goMod), module: mod };
  }
  return { files: await packageFiles(ctx, dir), dir, modules: {}, module: null };
}

/** Opens a file and moves the cursor to line/col (1-based). */
export async function reveal(ctx: ToolContext, path: string, line: number, col = 1): Promise<void> {
  const w = (await ctx.app.commands.execute('docmanager:open', { path, factory: 'Editor' })) as IDocumentWidget<FileEditor> | undefined;
  const target = w ?? (ctx.docManager.findWidget(path) as IDocumentWidget<FileEditor> | undefined);
  if (!target) return;
  await target.context.ready;
  const ed = target.content.editor;
  const pos = { line: Math.max(0, line - 1), column: Math.max(0, col - 1) };
  ed.setCursorPosition(pos);
  ed.revealPosition(pos);
  ed.focus();
}

/** Byte offset (as the engine counts: UTF-8) ↔ JavaScript string index. */
export function byteToIndex(text: string, byteOffset: number): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    if (bytes >= byteOffset) return i;
    const c = text.codePointAt(i)!;
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (c >= 0x10000) i++;
  }
  return text.length;
}

export function indexToByte(text: string, index: number): number {
  return new TextEncoder().encode(text.slice(0, index)).length;
}
