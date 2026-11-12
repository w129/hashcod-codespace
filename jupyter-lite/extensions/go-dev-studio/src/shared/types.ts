// Shapes of the engine's JSON answers (engine/internal/*), mirrored for TypeScript.

export interface Edit { file: string; start: number; end: number; new: string; }
export interface Change { file: string; before: string; after: string; diff: string; }

export interface Problem { file: string; line: number; col: number; endLine: number; endCol: number; message: string; }
export interface Fix { title: string; edits: Edit[]; }
export interface Finding extends Problem { severity: 'error' | 'warning' | 'info'; source: string; code?: string; url?: string; fixes?: Fix[]; }
export interface InspectResult { findings: Finding[]; ran: string[]; skipped?: string[]; missing?: string[]; notes?: string[]; }

export interface CompletionItem {
  label: string; kind: string; detail?: string; doc?: string; insert: string; snippet?: boolean;
  from: number; to: number; extra?: Edit[]; score: number; fits?: boolean;
}
export interface Signature { label: string; params: string[]; active: number; doc?: string; }
export interface CompletionResult { items: CompletionItem[]; context: string; expected?: string; signature?: Signature; }
export interface Hover { name: string; kind: string; signature: string; doc?: string; package?: string; defFile?: string; defLine?: number; defCol?: number; }
export interface SymbolInfo { name: string; kind: string; signature: string; doc?: string; file: string; line: number; exported: boolean; methods?: SymbolInfo[]; }

export interface RefactorResult { changes: Change[]; summary: string; }

export interface CreateFile { path: string; content: string; }
export interface CreateResult { files: CreateFile[]; open: string; }
export interface Kind { ID: string; Label: string; }

export interface Require { path: string; version: string; indirect: boolean; sumZip: boolean; sumMod: boolean; status: string; replaced?: string; }
export interface ModInfo { module: string; go: string; toolchain?: string; requires: Require[]; replaces?: string[]; excludes?: string[]; retracts?: string[]; sumLines: number; problems?: string[]; }
export interface TidyPlan { goMod: string; goSum: string; modDiff: string; sumDiff: string; added: string[]; removed: string[]; changed: string[]; unresolved: string[]; buildList: string[]; edges: string[]; }
export interface VersionInfo { path: string; current: string; latest: string; versions: string[]; retracted: string[]; currentRetracted?: string; }

/** Packages of downloaded modules or of the module itself: import path → file name → source. */
export type Packages = Record<string, Record<string, string>>;

export interface DebugEvent { reason: string; goroutine: number; file?: string; line?: number; col?: number; func?: string; error?: string; }
export interface DebugFrame { index: number; name: string; file: string; line: number; }
export interface DebugVar { name: string; type: string; value: string; path: string; children: boolean; }
export interface DebugBreakpoint { file: string; line: number; valid: boolean; }
