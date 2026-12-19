// Menú «/» y «Convertir en»: los tipos de bloque con su nombre en español, su icono (Lucide, vía Iconify) y sus alias (también en
// inglés, como en Notion). Los grupos y el orden siguen los del menú «/» de Notion.
import type React from 'react';
import {
  AudioIcon, BookmarkIcon, BreadcrumbIcon, BulletIcon, CalloutIcon, CodeIcon, DividerIcon, EquationIcon, FileIcon, H1Icon, H2Icon, H3Icon,
  ImageIcon, NumberIcon, PageIcon, PageLinkIcon, QuoteIcon, TableIcon, TextIcon, TocIcon, TodoIcon, ToggleIcon, VideoIcon,
} from './icons';
import type { BlockType, Color } from './types';

type Icon = (p: { className?: string }) => React.ReactElement;
export interface Command { type: BlockType; label: string; hint: string; icon: Icon; keys: string; group: 'basic' | 'media' | 'advanced'; badge?: string }

export const COMMANDS: readonly Command[] = [
  { type: 'text', label: 'Texto', hint: 'Escribe sin formato.', icon: TextIcon, keys: 'texto parrafo text paragraph', group: 'basic' },
  { type: 'page', label: 'Página', hint: 'Una subpágina dentro de esta.', icon: PageIcon, keys: 'pagina subpagina page', group: 'basic' },
  { type: 'todo', label: 'Lista de tareas', hint: 'Marca lo que ya hiciste.', icon: TodoIcon, keys: 'tareas pendientes todo checkbox check []', group: 'basic', badge: '[]' },
  { type: 'h1', label: 'Título 1', hint: 'Título de sección grande.', icon: H1Icon, keys: 'titulo encabezado heading h1 #', group: 'basic', badge: '#' },
  { type: 'h2', label: 'Título 2', hint: 'Título de sección mediano.', icon: H2Icon, keys: 'titulo encabezado heading h2 ##', group: 'basic', badge: '##' },
  { type: 'h3', label: 'Título 3', hint: 'Título de sección pequeño.', icon: H3Icon, keys: 'titulo encabezado heading h3 ###', group: 'basic', badge: '###' },
  { type: 'table', label: 'Tabla', hint: 'Filas y columnas de texto.', icon: TableIcon, keys: 'tabla table grid celdas', group: 'basic' },
  { type: 'bullet', label: 'Lista con viñetas', hint: 'Una lista simple.', icon: BulletIcon, keys: 'lista vinetas bullet list ul -', group: 'basic', badge: '-' },
  { type: 'number', label: 'Lista numerada', hint: 'Una lista con números.', icon: NumberIcon, keys: 'lista numerada numbered ordered ol 1.', group: 'basic', badge: '1.' },
  { type: 'toggle', label: 'Lista desplegable', hint: 'Oculta contenido dentro.', icon: ToggleIcon, keys: 'desplegable toggle plegable >', group: 'basic', badge: '>' },
  { type: 'quote', label: 'Cita', hint: 'Destaca una cita.', icon: QuoteIcon, keys: 'cita quote blockquote "', group: 'basic', badge: '"' },
  { type: 'divider', label: 'Separador', hint: 'Divide secciones.', icon: DividerIcon, keys: 'separador divider linea hr ---', group: 'basic', badge: '---' },
  { type: 'link', label: 'Enlace a una página', hint: 'Apunta a otra de tus páginas.', icon: PageLinkIcon, keys: 'enlace pagina link page mencion', group: 'basic' },
  { type: 'callout', label: 'Destacado', hint: 'Un recuadro para resaltar.', icon: CalloutIcon, keys: 'destacado aviso callout nota !', group: 'basic' },
  { type: 'image', label: 'Imagen', hint: 'Sube una imagen (se cifra con la nota).', icon: ImageIcon, keys: 'imagen foto image picture', group: 'media' },
  { type: 'video', label: 'Vídeo', hint: 'YouTube o Vimeo, se carga al pulsar.', icon: VideoIcon, keys: 'video youtube vimeo embed', group: 'media' },
  { type: 'audio', label: 'Audio', hint: 'Sube un audio (se cifra con la nota).', icon: AudioIcon, keys: 'audio sonido musica mp3 voz', group: 'media' },
  { type: 'code', label: 'Código', hint: 'Código con resaltado.', icon: CodeIcon, keys: 'codigo code snippet ```', group: 'media', badge: '```' },
  { type: 'file', label: 'Archivo', hint: 'Adjunta un archivo de hasta 3 MB.', icon: FileIcon, keys: 'archivo adjunto file attachment pdf', group: 'media' },
  { type: 'bookmark', label: 'Marcador web', hint: 'Un enlace como tarjeta.', icon: BookmarkIcon, keys: 'marcador enlace link bookmark url web', group: 'media' },
  { type: 'toc', label: 'Tabla de contenido', hint: 'Los títulos de esta página.', icon: TocIcon, keys: 'tabla contenido indice toc table of contents', group: 'advanced' },
  { type: 'equation', label: 'Ecuación', hint: 'Fórmula en TeX.', icon: EquationIcon, keys: 'ecuacion formula math latex tex equation', group: 'advanced' },
  { type: 'th1', label: 'Título desplegable 1', hint: 'Título grande que oculta lo de dentro.', icon: H1Icon, keys: 'titulo desplegable toggle heading 1', group: 'advanced' },
  { type: 'th2', label: 'Título desplegable 2', hint: 'Título mediano que oculta lo de dentro.', icon: H2Icon, keys: 'titulo desplegable toggle heading 2', group: 'advanced' },
  { type: 'th3', label: 'Título desplegable 3', hint: 'Título pequeño que oculta lo de dentro.', icon: H3Icon, keys: 'titulo desplegable toggle heading 3', group: 'advanced' },
  { type: 'breadcrumb', label: 'Ruta de navegación', hint: 'Dónde está esta página.', icon: BreadcrumbIcon, keys: 'ruta navegacion breadcrumb migas', group: 'advanced' },
];

/** Tipos a los que se puede convertir un bloque desde su menú (los que no piden datos nuevos al convertirse). */
export const TURN_INTO: ReadonlySet<BlockType> = new Set(['text', 'h1', 'h2', 'h3', 'th1', 'th2', 'th3', 'bullet', 'number', 'todo', 'toggle', 'quote', 'callout', 'code', 'equation']);

export const GROUP_LABEL: Record<Command['group'], string> = { basic: 'Bloques básicos', media: 'Multimedia', advanced: 'Avanzado' };

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterCommands(query: string): Command[] {
  const q = fold(query.trim());
  if (!q) return COMMANDS.slice();
  const scored: Array<[number, Command]> = [];
  for (const c of COMMANDS) {
    const label = fold(c.label), keys = fold(c.keys);
    const score = label.startsWith(q) ? 3 : label.includes(q) ? 2 : keys.split(' ').some(k => k.startsWith(q)) ? 1 : 0;
    if (score) scored.push([score, c]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, c]) => c);
}

export const COLORS: ReadonlyArray<{ id: Color; label: string }> = [
  { id: 'default', label: 'Predeterminado' }, { id: 'gray', label: 'Gris' }, { id: 'brown', label: 'Marrón' },
  { id: 'orange', label: 'Naranja' }, { id: 'yellow', label: 'Amarillo' }, { id: 'green', label: 'Verde' },
  { id: 'blue', label: 'Azul' }, { id: 'purple', label: 'Morado' }, { id: 'pink', label: 'Rosa' }, { id: 'red', label: 'Rojo' },
];

/** Lenguajes del bloque de código: el valor se guarda en el bloque; `prism` es la gramática que lo pinta. */
export const CODE_LANGS: ReadonlyArray<{ id: string; label: string; prism: string }> = [
  { id: '', label: 'Texto plano', prism: 'plain' }, { id: 'typescript', label: 'TypeScript', prism: 'typescript' },
  { id: 'tsx', label: 'TSX', prism: 'tsx' }, { id: 'javascript', label: 'JavaScript', prism: 'javascript' },
  { id: 'jsx', label: 'JSX', prism: 'jsx' }, { id: 'python', label: 'Python', prism: 'python' }, { id: 'go', label: 'Go', prism: 'go' },
  { id: 'rust', label: 'Rust', prism: 'rust' }, { id: 'c', label: 'C', prism: 'c' }, { id: 'cpp', label: 'C++', prism: 'cpp' },
  { id: 'java', label: 'Java', prism: 'java' }, { id: 'c#', label: 'C#', prism: 'clike' }, { id: 'kotlin', label: 'Kotlin', prism: 'kotlin' },
  { id: 'swift', label: 'Swift', prism: 'swift' }, { id: 'ruby', label: 'Ruby', prism: 'ruby' }, { id: 'php', label: 'PHP', prism: 'clike' },
  { id: 'bash', label: 'Shell', prism: 'bash' }, { id: 'sql', label: 'SQL', prism: 'sql' }, { id: 'json', label: 'JSON', prism: 'json' },
  { id: 'yaml', label: 'YAML', prism: 'yaml' }, { id: 'markdown', label: 'Markdown', prism: 'markdown' },
  { id: 'html', label: 'HTML', prism: 'markup' }, { id: 'css', label: 'CSS', prism: 'css' }, { id: 'graphql', label: 'GraphQL', prism: 'graphql' },
];

export const PLACEHOLDER: Partial<Record<BlockType, string>> = {
  text: 'Escribe «/» para ver los comandos…', h1: 'Título 1', h2: 'Título 2', h3: 'Título 3',
  th1: 'Título desplegable 1', th2: 'Título desplegable 2', th3: 'Título desplegable 3', bullet: 'Lista', number: 'Lista',
  todo: 'Tarea', toggle: 'Desplegable', quote: 'Cita', callout: 'Escribe algo…',
};
