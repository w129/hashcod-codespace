// OpenCode's real tool set (https://github.com/anomalyco/opencode), re-implemented here against the browser VM
// (vm.js + exec.js) instead of a real OS process: same tool names/shape the agent loop expects, same effect
// on the user's own sandboxed filesystem (/workspace inside the v86 Linux VM), nothing reaches this server.
// `remember`/`list_skills`/`use_skill` are the agent-facing side of storage.js's Memory + Skills (see there).
// `stack_eval` runs the Forth-like stack machine (stack-vm/vm.c, a real C program compiled to WebAssembly) —
// a separate, instant, no-VM-roundtrip engine for arithmetic/logic, alongside (not instead of) real bash.
import * as storage from './storage.js';
import { stackEval } from './stackvm.js';

const WORKDIR = '/workspace';
const resolvePath = p => (!p ? WORKDIR : p.startsWith('/') ? p : `${WORKDIR}/${p}`);
const sh = s => `'${String(s).replace(/'/g, `'\\''`)}'`; // single-quote a value safely for the shell

export function makeTools(executor, vm) {
  async function bash({ command, timeout }) {
    const { stdout, exitCode } = await executor.run(command, { timeoutMs: Math.min(Math.max(Number(timeout) || 30000, 1000), 120000) });
    return { content: stdout.slice(-30000) || (exitCode === 0 ? '(sin salida)' : ''), isError: exitCode !== 0 };
  }

  async function read({ path }) {
    const text = await vm.text(resolvePath(path));
    if (!text) { const { exitCode } = await executor.run(`test -e ${sh(resolvePath(path))}`); if (exitCode !== 0) return { content: `No existe: ${path}`, isError: true }; }
    return { content: text.slice(0, 60000) };
  }

  async function write({ path, content }) {
    const full = resolvePath(path);
    const { exitCode } = await executor.run(`mkdir -p ${sh(full.split('/').slice(0, -1).join('/') || '/')}`);
    vm.write(full, String(content ?? ''));
    return { content: exitCode === 0 ? `Escrito: ${path}` : `No se pudo crear el directorio de ${path}`, isError: exitCode !== 0 };
  }

  async function edit({ path, oldString, newString }) {
    const full = resolvePath(path);
    const current = await vm.text(full);
    if (!current) return { content: `No existe: ${path}`, isError: true };
    const count = current.split(oldString).length - 1;
    if (count !== 1) return { content: `"oldString" debe aparecer exactamente una vez en ${path} (aparece ${count} veces).`, isError: true };
    vm.write(full, current.replace(oldString, newString));
    return { content: `Editado: ${path}` };
  }

  async function list({ path }) {
    const { stdout, exitCode } = await executor.run(`find ${sh(resolvePath(path))} -maxdepth 2 -not -path '*/node_modules/*' 2>&1 | head -200`);
    return { content: stdout || '(vacío)', isError: exitCode !== 0 };
  }

  async function glob({ pattern, path }) {
    const { stdout, exitCode } = await executor.run(`cd ${sh(resolvePath(path))} 2>/dev/null && find . -path ${sh('./' + String(pattern).replace(/^\.?\//, ''))} 2>&1 | head -200`);
    return { content: stdout || '(sin coincidencias)', isError: exitCode !== 0 };
  }

  async function grep({ pattern, path, glob: globFilter }) {
    const include = globFilter ? `--include=${sh(globFilter)} ` : '';
    const { stdout, exitCode } = await executor.run(`grep -rn ${include}-- ${sh(pattern)} ${sh(resolvePath(path))} 2>&1 | head -200`);
    return { content: stdout || '(sin coincidencias)', isError: exitCode !== 1 && exitCode !== 0 };
  }

  async function remember({ note }) {
    if (!note || !String(note).trim()) return { content: 'Falta qué recordar.', isError: true };
    const memory = await storage.appendMemory(String(note).trim());
    return { content: `Guardado en la memoria persistente.\n\nMemoria actual:\n${memory}` };
  }

  async function list_skills() {
    const skills = await storage.listSkills();
    if (!skills.length) return { content: 'No hay skills guardados todavía.' };
    return { content: skills.map(s => `- ${s.name}: ${s.description}`).join('\n') };
  }

  async function use_skill({ name }) {
    const skill = await storage.findSkill(name);
    if (!skill) return { content: `No existe un skill llamado "${name}".`, isError: true };
    return { content: `Procedimiento del skill "${skill.name}":\n${skill.body}` };
  }

  async function stack_eval({ program }) {
    if (!program || !String(program).trim()) return { content: 'Falta el programa.', isError: true };
    const output = await stackEval(program);
    return { content: output || '(sin salida; usa "." o ".s" para imprimir)' };
  }

  const handlers = { bash, read, write, edit, list, glob, grep, remember, list_skills, use_skill, stack_eval };

  const definitions = [
    { name: 'bash', description: 'Ejecuta un comando de shell real dentro de la máquina Linux del navegador (Bash 5). Usa rutas bajo /workspace.', parameters: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number', description: 'ms, máx 120000' } }, required: ['command'] } },
    { name: 'read', description: 'Lee un archivo de texto del workspace.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: 'write', description: 'Crea o reemplaza un archivo del workspace con el contenido dado.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
    { name: 'edit', description: 'Reemplaza una ocurrencia única y exacta de texto dentro de un archivo existente.', parameters: { type: 'object', properties: { path: { type: 'string' }, oldString: { type: 'string' }, newString: { type: 'string' } }, required: ['path', 'oldString', 'newString'] } },
    { name: 'list', description: 'Lista archivos y carpetas (2 niveles) bajo una ruta del workspace.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: [] } },
    { name: 'glob', description: 'Busca archivos cuyo nombre coincide con un patrón glob.', parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] } },
    { name: 'grep', description: 'Busca una expresión regular en los archivos del workspace.', parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, glob: { type: 'string', description: 'filtro de nombre de archivo, ej. "*.js"' } }, required: ['pattern'] } },
    { name: 'remember', description: 'Guarda una nota corta en tu memoria persistente (sobrevive a esta sesión y aparece en las futuras). Úsalo cuando el usuario te corrija algo o te pida que recuerdes una preferencia.', parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] } },
    { name: 'list_skills', description: 'Lista los skills (formas de trabajar guardadas) que el usuario ya definió.', parameters: { type: 'object', properties: {}, required: [] } },
    { name: 'use_skill', description: 'Trae el procedimiento completo de un skill guardado por su nombre exacto.', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'stack_eval', description: 'Ejecuta un programa en la máquina de pilas estilo Forth (motor en C compilado a WebAssembly, separado de bash e instantáneo: sin arrancar ni esperar la VM). Útil para cálculos y lógica rápidos. Palabras: enteros; + - * / mod; dup drop swap over rot; = < > <>; . .s emit cr space; if ... else ... then; : nombre ... ; para definir palabras nuevas; ( comentario ) y \\ comentario de línea.', parameters: { type: 'object', properties: { program: { type: 'string' } }, required: ['program'] } },
  ];

  return { definitions, async call(name, input) { const fn = handlers[name]; if (!fn) return { content: `Herramienta desconocida: ${name}`, isError: true }; try { return await fn(input || {}); } catch (e) { return { content: String(e?.message || e), isError: true }; } } };
}
