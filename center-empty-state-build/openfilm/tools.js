// The agent's tool set for OpenFilm: plain read/write/edit against the current project's files in
// IndexedDB (storage.js) — no VM, no shell, nothing reaches the server (the LLM relay itself,
// pi-agent.php, has no file/shell/network tool of its own; see opencode-build/src/tools.js for the
// sibling pattern this one follows). The agent writes real OpenFilm film.html / page files, so the
// Studio preview (filmModel.js) picks up its changes immediately.
import * as storage from './storage.js';

export function makeTools(projectId, { onFilesChanged } = {}) {
  async function list_files() {
    const files = await storage.listFiles(projectId);
    if (!files.length) return { content: '(proyecto vacío)' };
    return { content: files.map(f => `${f.path}  (${f.kind}, ${f.size}b)`).join('\n') };
  }

  async function read_file({ path }) {
    const content = await storage.readFile(projectId, String(path || ''));
    if (content === null) return { content: `No existe: ${path}`, isError: true };
    return { content };
  }

  async function write_file({ path, content }) {
    if (!path || !/^[\w.\-/]+\.html?$/i.test(String(path))) return { content: 'La ruta debe terminar en .html (film.html o una página de shot).', isError: true };
    await storage.writeFile(projectId, String(path), content);
    await storage.touchProject(projectId);
    onFilesChanged?.();
    return { content: `Escrito: ${path}` };
  }

  async function edit_file({ path, oldString, newString }) {
    const current = await storage.readFile(projectId, String(path || ''));
    if (current === null) return { content: `No existe: ${path}`, isError: true };
    const count = current.split(oldString).length - 1;
    if (count !== 1) return { content: `"oldString" debe aparecer exactamente una vez en ${path} (aparece ${count} veces).`, isError: true };
    await storage.writeFile(projectId, String(path), current.replace(oldString, newString));
    await storage.touchProject(projectId);
    onFilesChanged?.();
    return { content: `Editado: ${path}` };
  }

  async function delete_file({ path }) {
    if (path === 'film.html') return { content: 'No se puede borrar film.html — es el archivo principal del proyecto.', isError: true };
    await storage.deleteFile(projectId, String(path || ''));
    onFilesChanged?.();
    return { content: `Borrado: ${path}` };
  }

  async function list_assets() {
    const files = await storage.listFiles(projectId);
    const assets = files.filter(f => f.kind === 'asset');
    if (!assets.length) return { content: '(sin archivos subidos — pedile al usuario que suba video/audio/imágenes desde el panel de Archivos)' };
    return { content: assets.map(a => `${a.path}  (${a.size}b)`).join('\n') };
  }

  const handlers = { list_files, read_file, write_file, edit_file, delete_file, list_assets };

  const definitions = [
    { name: 'list_files', description: 'Lista los archivos de texto (film.html, páginas) y los archivos subidos (video/audio/imagen) del proyecto.', parameters: { type: 'object', properties: {}, required: [] } },
    { name: 'read_file', description: 'Lee un archivo de texto del proyecto (film.html o una página).', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: 'write_file', description: 'Crea o reemplaza un archivo .html del proyecto (film.html o una página de shot nueva o existente).', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
    { name: 'edit_file', description: 'Reemplaza una ocurrencia única y exacta de texto dentro de un archivo existente.', parameters: { type: 'object', properties: { path: { type: 'string' }, oldString: { type: 'string' }, newString: { type: 'string' } }, required: ['path', 'oldString', 'newString'] } },
    { name: 'delete_file', description: 'Borra una página del proyecto (no film.html).', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: 'list_assets', description: 'Lista los archivos de video/audio/imagen que el usuario subió a este proyecto, para referenciarlos desde film.html.', parameters: { type: 'object', properties: {}, required: [] } },
  ];

  return { definitions, async call(name, input) { const fn = handlers[name]; if (!fn) return { content: `Herramienta desconocida: ${name}`, isError: true }; try { return await fn(input || {}); } catch (e) { return { content: String(e?.message || e), isError: true }; } } };
}
