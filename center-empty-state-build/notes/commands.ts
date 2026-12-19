// Menú «/» y «Convertir en»: los tipos de bloque con su nombre en español y sus alias (también en inglés, como en Notion).
import type { BlockType, Color } from './types';

export interface Command { type: BlockType; label: string; hint: string; glyph: string; keys: string; group: 'basic' | 'media' | 'advanced' }

export const COMMANDS: readonly Command[] = [
  { type: 'text', label: 'Texto', hint: 'Escribe sin formato.', glyph: 'Aa', keys: 'texto parrafo text paragraph', group: 'basic' },
  { type: 'h1', label: 'Título 1', hint: 'Título de sección grande.', glyph: 'H1', keys: 'titulo encabezado heading h1 #', group: 'basic' },
  { type: 'h2', label: 'Título 2', hint: 'Título de sección mediano.', glyph: 'H2', keys: 'titulo encabezado heading h2 ##', group: 'basic' },
  { type: 'h3', label: 'Título 3', hint: 'Título de sección pequeño.', glyph: 'H3', keys: 'titulo encabezado heading h3 ###', group: 'basic' },
  { type: 'bullet', label: 'Lista con viñetas', hint: 'Una lista simple.', glyph: '•', keys: 'lista vinetas bullet list ul -', group: 'basic' },
  { type: 'number', label: 'Lista numerada', hint: 'Una lista con números.', glyph: '1.', keys: 'lista numerada numbered ordered ol 1.', group: 'basic' },
  { type: 'todo', label: 'Lista de tareas', hint: 'Marca lo que ya hiciste.', glyph: '☐', keys: 'tareas pendientes todo checkbox check []', group: 'basic' },
  { type: 'toggle', label: 'Desplegable', hint: 'Oculta contenido dentro.', glyph: '▸', keys: 'desplegable toggle plegable >', group: 'basic' },
  { type: 'quote', label: 'Cita', hint: 'Destaca una cita.', glyph: '❝', keys: 'cita quote blockquote "', group: 'basic' },
  { type: 'callout', label: 'Destacado', hint: 'Un recuadro para resaltar.', glyph: '💡', keys: 'destacado aviso callout nota !', group: 'basic' },
  { type: 'divider', label: 'Separador', hint: 'Divide secciones.', glyph: '—', keys: 'separador divider linea hr ---', group: 'basic' },
  { type: 'page', label: 'Página', hint: 'Una subpágina dentro de esta.', glyph: '▤', keys: 'pagina subpagina page', group: 'basic' },
  { type: 'image', label: 'Imagen', hint: 'Sube una imagen (se cifra con la nota).', glyph: '▣', keys: 'imagen foto image picture', group: 'media' },
  { type: 'video', label: 'Vídeo', hint: 'YouTube o Vimeo, se carga al pulsar.', glyph: '▶', keys: 'video youtube vimeo embed', group: 'media' },
  { type: 'bookmark', label: 'Marcador web', hint: 'Un enlace como tarjeta.', glyph: '↗', keys: 'marcador enlace link bookmark url web', group: 'media' },
  { type: 'code', label: 'Código', hint: 'Código con resaltado.', glyph: '</>', keys: 'codigo code snippet ```', group: 'advanced' },
  { type: 'equation', label: 'Ecuación', hint: 'Fórmula en TeX.', glyph: 'Σ', keys: 'ecuacion formula math latex tex equation', group: 'advanced' },
];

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
  text: 'Escribe «/» para ver los comandos…', h1: 'Título 1', h2: 'Título 2', h3: 'Título 3', bullet: 'Lista', number: 'Lista',
  todo: 'Tarea', toggle: 'Desplegable', quote: 'Cita', callout: 'Escribe algo…',
};
