// A bounded Hashcod DSL: parsed data, never JavaScript or shell source.
import { parseConDat } from './condat-language.js';
import { parseStNet } from './stnet-language.js';
export const MAX_COMMAND_SOURCE_LENGTH = 70000;
export const COMMANDS = Object.freeze([
  ['help', 'hashcod ayuda', 'Muestra los comandos disponibles.'],
  ['open', 'hashcod abrir "herramienta"', 'Abre una herramienta con los permisos de tu sesión.'],
  ['status', 'hashcod estado minired', 'Consulta el modelo activo en tu fábrica.'],
  ['predict', 'hashcod predecir rol con ["python", "docker"]', 'Consulta el rol recomendado por tu modelo ONNX.'],
  ['search', 'hashcod buscar markdown "consulta"', 'Busca documentos de tu cuenta en este navegador.'],
  ['view', 'hashcod ver "archivo"', 'Muestra como texto un archivo de Files, sin descargarlo. Pide su código de acceso.'],
  ['import', 'con.dat { código }', 'Detecta el lenguaje y envía el código a su editor, sin ejecutarlo.'],
  ['stnet', 'st-net ( código\n;\notro código )', 'Prepara los bloques de código de una minired sin ejecutarlos.'],
  ['blocks', 'hashcod bloques', 'Lista los bloques abiertos y sus destinos de importación.'],
  ['diagnostics', 'hashcod diagnostico', 'Resume los borradores del espacio de trabajo sin ejecutar código.'],
].map(([id, syntax, description]) => Object.freeze({ id, syntax, description })));
export const TOOL_TARGETS = Object.freeze([
  ['cuaderno', 'Cuaderno de IA', 'notebook', '1-1'], ['diagramas', 'Diagramas', 'diagrams', '1-2'],
  ['backend', 'Backend', 'backend', '1-3'], ['drawdb', 'drawDB', 'drawdb', '1-4'],
  ['empaquetador', 'Empaquetador', 'pack', '2-1'], ['agentes', 'Espacio de agentes', 'pi', '2-2'],
  ['bash', 'Hashcod Bash', 'bash', '2-3'], ['constructor', 'Constructor visual', 'builder', '2-4'],
  ['ocr', 'Escáner OCR', 'ocr', '3-1'], ['craft', 'Hashcod Craft', 'wordcraft', '3-2'],
  ['anatomy', 'Anatomy', 'anatomy', '3-3'], ['opencode', 'OpenCode', 'opencode', '3-4'],
  ['opendesign', 'OpenDesign', 'open-design', '4-1'], ['twindesk', 'TwinDesk', 'twindesk', '4-2'],
  ['apk', 'Instalador APK', 'app-installer', '4-3'], ['diseno', 'Sistema de Diseño', 'design-system', '4-4'],
  ['openfilm', 'OpenFilm Studio', 'openfilm', '5-1'], ['enviar', 'Enviar archivos', 'send', '5-2'],
  ['servidores', 'Mis servidores', 'nodes', '5-3'],
  ['fabrica', 'Fábrica de miniredes', 'factory', null], ['markdown', 'Biblioteca Markdown', 'markdown', null],
].map(([id, label, name, slot]) => Object.freeze({ id, label, event: `hashcod:${name}-open`, slot })));
export const COMMAND_EXAMPLES = Object.freeze(['hashcod ayuda', 'hashcod abrir "fabrica"', 'hashcod estado minired', 'hashcod predecir rol con ["python", "docker"]', 'hashcod buscar markdown "infraestructura"', 'hashcod ver "informe.pdf"', 'con.dat { const saludo = "Hola"; }', 'st-net (\nimport numpy as np\n\ndef red(x):\n    return np.maximum(x, 0)\n;\nconst skills = ["python", "docker"];\n)', 'hashcod bloques', 'hashcod diagnostico']);
const normal = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function fail(message) { throw new Error(message); }
function text(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /\p{C}/u.test(value)) fail(`${label}: escribe texto de entre 1 y ${limit} caracteres, sin caracteres de control.`);
  return value.trim();
}
function tokenize(source) {
  const tokens = []; let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    const start = i;
    if (source[i] === '[') {
      let value; try { value = JSON.parse(source.slice(i)); } catch { fail('La lista de skills debe ser JSON válido: ["python", "docker"].'); }
      tokens.push({ kind: 'array', value }); break;
    }
    if (source[i] === '"') {
      i++; while (i < source.length && source[i] !== '"') { if (source[i] === '\\') i++; i++; }
      if (i >= source.length) fail('Falta cerrar una comilla doble.');
      i++; let value; try { value = JSON.parse(source.slice(start, i)); } catch { fail('El texto entre comillas no es válido. Usa escapes JSON.'); }
      tokens.push({ kind: 'text', value });
    } else {
      while (i < source.length && !/\s/.test(source[i])) i++;
      const value = source.slice(start, i);
      if (!/^[a-záéíóúüñ-]+$/i.test(value)) fail('Símbolo no permitido. Escribe hashcod ayuda.');
      tokens.push({ kind: 'word', value: normal(value) });
    }
    if (tokens.length > 6) fail('Introduce un solo comando por ejecución.');
  }
  return tokens;
}
export function parseHashcodCommand(input) {
  if (typeof input === 'string' && /^\s*st-net\b/i.test(input)) {
    return Object.freeze({ schema: 'hashcod.command.v1', source: input, id: 'stnet', args: parseStNet(input) });
  }
  if (typeof input === 'string' && /^\s*con\.dat\b/i.test(input)) {
    if (input.length > MAX_COMMAND_SOURCE_LENGTH) fail('con.dat admite hasta 64 KiB de código.');
    const data = parseConDat(input);
    const candidates = Object.freeze(data.candidates.map(item => Object.freeze({ id: item.id, label: item.label })));
    return Object.freeze({ schema: 'hashcod.command.v1', source: input, id: 'import', args: Object.freeze({ ...data, candidates }) });
  }
  if (typeof input !== 'string' || input.length > 2048 || /[\r\n\u0000-\u0008\u000b-\u001f\u007f]/.test(input)) fail('Introduce un comando de hasta 2048 caracteres, sin saltos de línea.');
  const source = input.trim(), tokens = tokenize(source);
  const words = (...values) => values.every((word, i) => tokens[i]?.kind === 'word' && tokens[i].value === word);
  const make = (id, args) => Object.freeze({ schema: 'hashcod.command.v1', source, id, args: Object.freeze(args) });
  if (!words('hashcod')) fail('Los comandos empiezan por hashcod. Escribe hashcod ayuda.');
  if (words('hashcod', 'ayuda') && tokens.length === 2) return make('help', {});
  if (words('hashcod', 'bloques') && tokens.length === 2) return make('blocks', {});
  if (words('hashcod', 'diagnostico') && tokens.length === 2) return make('diagnostics', {});
  if (words('hashcod', 'abrir') && tokens.length === 3 && ['word', 'text'].includes(tokens[2].kind)) {
    const name = text(tokens[2].value, 100, 'Herramienta');
    const tool = TOOL_TARGETS.find(item => normal(item.id) === normal(name) || normal(item.label) === normal(name));
    if (!tool) fail('Herramienta desconocida. Consulta sus nombres con hashcod ayuda.');
    return make('open', { target: tool.id });
  }
  if (words('hashcod', 'estado', 'minired') && tokens.length === 3) return make('status', {});
  if (words('hashcod', 'predecir', 'rol', 'con') && tokens.length === 5 && tokens[4].kind === 'array') {
    const values = tokens[4].value;
    if (!Array.isArray(values) || !values.length || values.length > 64) fail('Introduce entre 1 y 64 skills.');
    return make('predict', { skills: Object.freeze([...new Set(values.map(value => text(value, 160, 'Skill')))]) });
  }
  if (words('hashcod', 'ver') && tokens.length === 3 && tokens[2].kind === 'text') {
    const name = text(tokens[2].value, 255, 'Archivo');
    if (/[\\/]/.test(name)) fail('Escribe solo el nombre del archivo, tal como aparece en Files.');
    return make('view', { name });
  }
  if (words('hashcod', 'buscar', 'markdown') && tokens.length === 4 && tokens[3].kind === 'text') return make('search', { query: text(tokens[3].value, 500, 'Búsqueda') });
  fail('Sintaxis no válida. Escribe hashcod ayuda o elige un ejemplo.');
}
export function completeHashcodCommand(input, fileNames = []) {
  if (typeof input !== 'string' || input.length > 2048 || /[\r\n\u0000]/.test(input)) return [];
  const prefix = normal(input.trimStart());
  if (/^(?:con\.dat\s*\{|st-net\s*\()/.test(prefix)) return [];
  if (prefix.startsWith('hashcod abrir')) {
    const tail = prefix.slice(13).trim().replace(/^"/, '').replace(/"$/, '');
    return TOOL_TARGETS.filter(tool => normal(tool.id).startsWith(tail) || normal(tool.label).startsWith(tail)).map(tool => ({ label: `hashcod abrir "${tool.id}"`, value: `hashcod abrir "${tool.id}"`, description: `Abrir ${tool.label}` }));
  }
  if (prefix.startsWith('hashcod ver')) {
    const tail = prefix.slice(11).trim().replace(/^"/, '').replace(/"$/, '');
    return [...new Set(fileNames)].filter(name => normal(name).startsWith(tail)).slice(0, 20).map(name => ({ label: `hashcod ver ${JSON.stringify(name)}`, value: `hashcod ver ${JSON.stringify(name)}`, description: 'Ver este archivo en la consola' }));
  }
  return COMMANDS.map((item, i) => ({ label: item.syntax, value: COMMAND_EXAMPLES[i], description: item.description })).filter(item => normal(item.value).startsWith(prefix));
}
export function commandNavigationTarget(action) { return TOOL_TARGETS.find(tool => tool.event === action?.event && tool.slot === action?.detail?.slot) || null; }


