// Tipos de Notas: los mismos campos que notes-engine/model.go (el motor en Go es quien valida).
import type { Span } from './rich';
export type BlockType =
  | 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'todo' | 'toggle' | 'quote' | 'callout'
  | 'divider' | 'code' | 'image' | 'bookmark' | 'video' | 'page' | 'equation'
  // Títulos desplegables, tabla simple, tabla de contenido, ruta de navegación, enlace a una página, archivo y audio.
  | 'th1' | 'th2' | 'th3' | 'table' | 'toc' | 'breadcrumb' | 'link' | 'file' | 'audio';

export type Color =
  | 'default' | 'gray' | 'brown' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'red'
  | 'gray_bg' | 'brown_bg' | 'orange_bg' | 'yellow_bg' | 'green_bg' | 'blue_bg' | 'purple_bg' | 'pink_bg' | 'red_bg';

export interface Block {
  id: string;
  type: BlockType;
  /** Texto con formato (datos tipados, nunca HTML) de los bloques de texto, títulos, listas, cita y destacado. */
  rich?: Span[];
  /** Solo código y ecuación: texto plano. */
  text?: string;
  checked?: boolean;
  open?: boolean;
  indent?: number;
  color?: Color | '';
  lang?: string;
  url?: string;
  icon?: string;
  /** Pie de imagen: texto plano. */
  caption?: string;
  title?: string;
  page?: string;
  /** Tabla simple: celdas de texto plano, fila por fila (todas las filas con el mismo número de columnas). */
  rows?: string[][];
  /** Tabla simple: la primera fila es encabezado. */
  header?: boolean;
}

export type PageFont = '' | 'serif' | 'mono';

export interface CodeRow {
  code: string;
  names?: string[];
  count: number;
  bytes: number;
  expires: number;
  created: number;
}

export interface Page {
  id: string;
  parent?: string;
  kind: 'page' | 'codes';
  title: string;
  icon?: string;
  cover?: string;
  favorite?: boolean;
  trashed?: boolean;
  fullWidth?: boolean;
  /** Tipo de letra de la página, como en Notion: predeterminada, serif o monoespaciada. */
  font?: PageFont;
  /** Texto pequeño. */
  small?: boolean;
  /** Página bloqueada: se lee pero no se edita hasta desbloquearla. */
  locked?: boolean;
  order: number;
  created: number;
  updated: number;
  blocks: Block[];
  codes?: CodeRow[];
}

export interface Summary {
  id: string;
  parent?: string;
  kind: 'page' | 'codes';
  title: string;
  icon?: string;
  cover?: string;
  favorite?: boolean;
  trashed?: boolean;
  order: number;
  created: number;
  updated: number;
  preview?: string;
  blocks: number;
  codes?: number;
}

export interface Head { id: string; seq: number; at?: number }

export interface Version { id: string; seq: number; at: number; note: 'edit' | 'code' | 'restore' | 'rollback' | 'compact'; touched?: string[] }

export interface SearchHit { id: string; score: number; snippet: string }

export interface DiffLine { op: 'eq' | 'add' | 'del'; text: string }

export interface ToolStatus { index: boolean; audit: boolean; export: boolean; video: boolean }

export interface Workspace { pages: Summary[]; head: Head; newCodes: number; tools: ToolStatus }

export interface AuditReport { ok: boolean; manifests: number; objects: number; anchor: string; errors: string[] }

export interface VideoMeta { url: string; title: string; channel?: string; duration?: number; thumbnail?: string; embed: string; provider: 'youtube' | 'vimeo' }
