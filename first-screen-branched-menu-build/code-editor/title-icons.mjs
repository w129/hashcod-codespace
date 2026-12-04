// Iconos del título (cabecera «---» de un Markdown), como el icono de página de Notion pero a la derecha del título. Se guardan en
// la propia cabecera, así el archivo sigue siendo portable (lo mismo que hacen Obsidian Iconize y otros):
//   ---
//   Name: Execution of a new process      ← el título (la clave «title», o si no la primera)
//   icon: rocket                          ← el icono
//   icon-color: "#D44C47"                 ← su color (sin esta línea: negro, el predeterminado)
//   icon-size: 28                         ← su tamaño en px, de 14 a 48 (sin esta línea: 18)
//   ---
// Iconos lineales de Hugeicons (MIT); el árbol africano es el que eligió el dueño para el botón (pulsoicon «african-tree»).
// Lo usan el núcleo (marca en el canal de números, icono en el editor y en la vista previa) y la ventanita de iconos.
import {
  Leaf01Icon, Tree01Icon, Tree06Icon, Plant01Icon, Plant02Icon, FlowerIcon, Sun03Icon, Moon02Icon, CloudIcon, FireIcon, DropletIcon, SnowIcon,
  StarIcon, Apple01Icon, Briefcase01Icon, Folder01Icon, File01Icon, Task01Icon, Calendar03Icon, Clock01Icon, Target02Icon, ChartLineData01Icon,
  PresentationBarChart01Icon, Mail01Icon, Note01Icon, Book02Icon, CheckListIcon, Analytics01Icon, DashboardSquare01Icon, FlowchartIcon,
  CodeIcon, SourceCodeIcon, CommandLineIcon, ComputerIcon, SmartPhone01Icon, Database01Icon, CloudServerIcon, Bug01Icon, Robot01Icon,
  AiBrain01Icon, CpuIcon, Wifi01Icon, GitBranchIcon, Layers01Icon, PuzzleIcon, Idea01Icon, Rocket01Icon, Flag01Icon, Bookmark01Icon, Tag01Icon,
  FavouriteIcon, Award01Icon, DiamondIcon, CrownIcon, Medal01Icon, CheckmarkCircle02Icon, Alert02Icon, InformationCircleIcon, LockIcon,
  Shield01Icon, Key01Icon, Search01Icon, Settings01Icon, ZapIcon, Megaphone01Icon, Message01Icon, Pin02Icon, Link01Icon, UserIcon,
  UserGroupIcon, Home01Icon, Globe02Icon, MapsLocation01Icon, Building03Icon, Car01Icon, Airplane01Icon, AnchorIcon, Compass01Icon,
  Coffee01Icon, Pizza01Icon, MusicNote01Icon, Camera01Icon, Image01Icon, Video01Icon, PaintBoardIcon, GiftIcon, ShoppingCart01Icon,
  Wallet01Icon, Money03Icon, Package01Icon, Archive01Icon, Wrench01Icon, TestTube01Icon, Atom01Icon, Mortarboard01Icon, Brain01Icon,
  Dumbbell01Icon, Basketball01Icon, Activity01Icon,
} from '@hugeicons/core-free-icons';
import { MORE_TITLE_ICON_GROUPS } from './title-icons-more.mjs';

const STROKE = { stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: '1.6' };
/** El árbol africano (el botón del canal de números), en el mismo formato que los de Hugeicons. */
export const AFRICAN_TREE = [
  ['path', { d: 'M2 8c1-1.5 3-2.5 5-2 1.5-1.5 3.5-1.5 5 0 1.5-1.5 3.5-1.5 5 0 2-.5 4 .5 5 2-1 1-2.5 1.5-4 1.5H6c-1.5 0-3-.5-4-1.5Z', ...STROKE, key: '0' }],
  ['path', { d: 'M11 21c0-3 .5-5 1.5-7.5L8 9.5', ...STROKE, key: '1' }],
  ['path', { d: 'M12.5 13.5c1-1.5 2.5-3 4.5-4', ...STROKE, key: '2' }],
  ['path', { d: 'M15 11.5 14 9.5', ...STROKE, key: '3' }],
  ['path', { d: 'M7 21h9', ...STROKE, key: '4' }],
];

// [id, nombre, icono, palabras para buscar]; los 100 primeros aquí y 200 más en title-icons-more.mjs
const BASE_TITLE_ICON_GROUPS = [
  { name: 'Naturaleza', icons: [
    ['african-tree', 'Árbol africano', AFRICAN_TREE, 'sabana naturaleza'], ['leaf', 'Hoja', Leaf01Icon, 'planta verde'], ['tree', 'Árbol', Tree01Icon, 'bosque'],
    ['pine', 'Pino', Tree06Icon, 'bosque navidad'], ['sprout', 'Brote', Plant01Icon, 'crecer semilla'], ['plant', 'Planta', Plant02Icon, 'maceta'],
    ['flower', 'Flor', FlowerIcon, 'jardín'], ['sun', 'Sol', Sun03Icon, 'día clima'], ['moon', 'Luna', Moon02Icon, 'noche'], ['cloud', 'Nube', CloudIcon, 'clima'],
    ['fire', 'Fuego', FireIcon, 'llama urgente'], ['drop', 'Gota', DropletIcon, 'agua'], ['snow', 'Nieve', SnowIcon, 'frío invierno'],
    ['star', 'Estrella', StarIcon, 'favorito'], ['apple', 'Manzana', Apple01Icon, 'fruta'],
  ] },
  { name: 'Trabajo', icons: [
    ['briefcase', 'Maletín', Briefcase01Icon, 'empresa negocio'], ['folder', 'Carpeta', Folder01Icon, 'archivos'], ['file', 'Archivo', File01Icon, 'documento'],
    ['task', 'Tarea', Task01Icon, 'pendiente'], ['checklist', 'Lista', CheckListIcon, 'tareas'], ['calendar', 'Calendario', Calendar03Icon, 'fecha agenda'],
    ['clock', 'Reloj', Clock01Icon, 'hora tiempo'], ['target', 'Objetivo', Target02Icon, 'meta diana'], ['chart', 'Gráfica', ChartLineData01Icon, 'datos'],
    ['presentation', 'Presentación', PresentationBarChart01Icon, 'reunión'], ['analytics', 'Análisis', Analytics01Icon, 'métricas'],
    ['dashboard', 'Panel', DashboardSquare01Icon, 'tablero'], ['flowchart', 'Diagrama', FlowchartIcon, 'proceso flujo'], ['mail', 'Correo', Mail01Icon, 'email'],
    ['note', 'Nota', Note01Icon, 'apunte'], ['book', 'Libro', Book02Icon, 'leer manual'],
  ] },
  { name: 'Tecnología', icons: [
    ['code', 'Código', CodeIcon, 'programar'], ['source', 'Fuente', SourceCodeIcon, 'programar'], ['terminal', 'Terminal', CommandLineIcon, 'consola'],
    ['computer', 'Computadora', ComputerIcon, 'pc'], ['phone', 'Teléfono', SmartPhone01Icon, 'móvil celular'], ['database', 'Base de datos', Database01Icon, 'datos'],
    ['server', 'Servidor', CloudServerIcon, 'nube'], ['bug', 'Error', Bug01Icon, 'bicho fallo'], ['robot', 'Robot', Robot01Icon, 'bot'],
    ['ai', 'IA', AiBrain01Icon, 'inteligencia artificial'], ['cpu', 'Procesador', CpuIcon, 'chip'], ['wifi', 'Wifi', Wifi01Icon, 'red internet'],
    ['branch', 'Rama', GitBranchIcon, 'git'], ['layers', 'Capas', Layers01Icon, 'pila'], ['puzzle', 'Pieza', PuzzleIcon, 'módulo plugin'],
  ] },
  { name: 'Símbolos', icons: [
    ['idea', 'Idea', Idea01Icon, 'foco bombilla'], ['rocket', 'Cohete', Rocket01Icon, 'lanzamiento'], ['flag', 'Bandera', Flag01Icon, 'meta'],
    ['bookmark', 'Marcador', Bookmark01Icon, 'guardar'], ['tag', 'Etiqueta', Tag01Icon, 'categoría'], ['heart', 'Corazón', FavouriteIcon, 'favorito amor'],
    ['award', 'Premio', Award01Icon, 'logro'], ['diamond', 'Diamante', DiamondIcon, 'valor'], ['crown', 'Corona', CrownIcon, 'rey premium'],
    ['medal', 'Medalla', Medal01Icon, 'ganador'], ['check', 'Hecho', CheckmarkCircle02Icon, 'listo correcto'], ['alert', 'Alerta', Alert02Icon, 'aviso cuidado'],
    ['info', 'Información', InformationCircleIcon, 'nota'], ['lock', 'Candado', LockIcon, 'seguro privado'], ['shield', 'Escudo', Shield01Icon, 'seguridad'],
    ['key', 'Llave', Key01Icon, 'clave acceso'], ['search', 'Buscar', Search01Icon, 'lupa'], ['settings', 'Ajustes', Settings01Icon, 'engranaje'],
    ['bolt', 'Rayo', ZapIcon, 'rápido energía'], ['megaphone', 'Anuncio', Megaphone01Icon, 'noticia'], ['message', 'Mensaje', Message01Icon, 'chat'],
    ['pin', 'Chincheta', Pin02Icon, 'fijar'], ['link', 'Enlace', Link01Icon, 'url'],
  ] },
  { name: 'Lugares y personas', icons: [
    ['user', 'Persona', UserIcon, 'usuario'], ['team', 'Equipo', UserGroupIcon, 'grupo personas'], ['home', 'Casa', Home01Icon, 'inicio'],
    ['globe', 'Mundo', Globe02Icon, 'web global'], ['location', 'Ubicación', MapsLocation01Icon, 'mapa lugar'], ['building', 'Edificio', Building03Icon, 'oficina'],
    ['car', 'Auto', Car01Icon, 'coche'], ['plane', 'Avión', Airplane01Icon, 'viaje'], ['anchor', 'Ancla', AnchorIcon, 'barco'], ['compass', 'Brújula', Compass01Icon, 'rumbo'],
  ] },
  { name: 'Vida y objetos', icons: [
    ['coffee', 'Café', Coffee01Icon, 'taza'], ['pizza', 'Pizza', Pizza01Icon, 'comida'], ['music', 'Música', MusicNote01Icon, 'canción'],
    ['camera', 'Cámara', Camera01Icon, 'foto'], ['image', 'Imagen', Image01Icon, 'foto'], ['video', 'Video', Video01Icon, 'película'],
    ['paint', 'Pintura', PaintBoardIcon, 'arte diseño'], ['gift', 'Regalo', GiftIcon, 'sorpresa'], ['cart', 'Carrito', ShoppingCart01Icon, 'compras tienda'],
    ['wallet', 'Cartera', Wallet01Icon, 'dinero'], ['money', 'Dinero', Money03Icon, 'pago'], ['package', 'Paquete', Package01Icon, 'envío caja'],
    ['archive', 'Archivo muerto', Archive01Icon, 'caja guardar'], ['wrench', 'Llave inglesa', Wrench01Icon, 'herramienta arreglar'],
    ['test-tube', 'Probeta', TestTube01Icon, 'ciencia prueba'], ['atom', 'Átomo', Atom01Icon, 'ciencia física'], ['graduation', 'Graduación', Mortarboard01Icon, 'escuela'],
    ['brain', 'Cerebro', Brain01Icon, 'pensar'], ['gym', 'Pesas', Dumbbell01Icon, 'ejercicio'], ['ball', 'Balón', Basketball01Icon, 'deporte'],
    ['activity', 'Actividad', Activity01Icon, 'pulso salud'],
  ] },
];
export const TITLE_ICON_GROUPS = [...BASE_TITLE_ICON_GROUPS, ...MORE_TITLE_ICON_GROUPS];
const BY_ID = new Map(TITLE_ICON_GROUPS.flatMap(g => g.icons.map(([id, name, icon, keys]) => [id, { id, name, icon, keys, group: g.name }])));
export const titleIcon = id => BY_ID.get(id) || null;

/** Colores como los de Notion; el negro es el predeterminado (sin «icon-color» en la cabecera, y en tema oscuro, el del texto). */
export const TITLE_ICON_COLORS = [
  { id: 'default', name: 'Negro', value: null, swatch: '#191919' }, { id: 'gray', name: 'Gris', value: '#787774' },
  { id: 'brown', name: 'Café', value: '#9F6B53' }, { id: 'orange', name: 'Naranja', value: '#D9730D' }, { id: 'yellow', name: 'Amarillo', value: '#CB912F' },
  { id: 'green', name: 'Verde', value: '#448361' }, { id: 'blue', name: 'Azul', value: '#337EA9' }, { id: 'purple', name: 'Morado', value: '#9065B0' },
  { id: 'pink', name: 'Rosa', value: '#C14C8A' }, { id: 'red', name: 'Rojo', value: '#D44C47' },
];
const COLOR_OK = /^#[0-9a-fA-F]{6}$/;
export const TITLE_ICON_SIZE = { min: 14, max: 48, step: 2, default: 18 };
const sizeOf = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= TITLE_ICON_SIZE.min && n <= TITLE_ICON_SIZE.max ? n : null; };

/**
 * La cabecera «---» del principio del documento: sus líneas (1…n), sus entradas, el título y el icono. null si no hay cabecera cerrada.
 * Igual que la vista previa: «---» en la primera línea y otra «---» (o «...») que la cierra, en las primeras 80 líneas.
 */
export function readFrontMatter(doc) {
  const lines = String(doc).split('\n');
  if (!/^﻿?---[ \t]*\r?$/.test(lines[0] || '')) return null;
  let close = -1;
  for (let i = 1; i < Math.min(lines.length, 80); i++) if (/^(?:---|\.\.\.)[ \t]*\r?$/.test(lines[i])) { close = i; break; }
  if (close < 0) return null;
  const entries = [];
  for (let i = 1; i < close; i++) {
    const m = /^([A-Za-z0-9_.-]+):[ \t]*(.*?)\r?$/.exec(lines[i]);
    if (m) entries.push({ line: i + 1, key: m[1], value: m[2].replace(/^(["'])(.*)\1$/, '$2') });
  }
  const find = key => entries.find(e => e.key.toLowerCase() === key);
  const isIconKey = e => /^icon(-color|-size)?$/i.test(e.key);
  const title = find('title') || entries.find(e => !isIconKey(e)) || null;
  const iconEntry = find('icon'), colorEntry = find('icon-color'), sizeEntry = find('icon-size');
  const icon = iconEntry && titleIcon(iconEntry.value) ? iconEntry.value : null;
  const color = colorEntry && COLOR_OK.test(colorEntry.value) ? colorEntry.value.toUpperCase() : null;
  const size = (sizeEntry && sizeOf(sizeEntry.value)) || TITLE_ICON_SIZE.default;
  return { openLine: 1, closeLine: close + 1, entries, title, icon, color, size, iconLine: iconEntry?.line || null, colorLine: colorEntry?.line || null, sizeLine: sizeEntry?.line || null };
}

/** Los cambios de texto que ponen (o quitan, con id null) el icono en la cabecera: [{fromLine, toLine, insert}] por líneas 1…n. */
export function titleIconEdits(doc, id, color, size) {
  const fm = readFrontMatter(doc);
  if (!fm) return null;
  const col = color && COLOR_OK.test(color) ? color.toUpperCase() : null;
  const edits = [], add = [];
  const set = (line, text) => (line ? edits.push({ line, text }) : text !== null && add.push(text));
  set(fm.iconLine, id ? `icon: ${id}` : null);
  set(fm.colorLine, id && col ? `icon-color: "${col}"` : null);
  const px = sizeOf(size);
  set(fm.sizeLine, id && px && px !== TITLE_ICON_SIZE.default ? `icon-size: ${px}` : null);
  return { edits, add, closeLine: fm.closeLine };
}

const ATTR = { strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin', strokeWidth: 'stroke-width', fillRule: 'fill-rule', clipRule: 'clip-rule', strokeMiterlimit: 'stroke-miterlimit' };
/** El icono como <svg> (nodos DOM; sin estilos en línea: el color va en los atributos stroke/fill, que la CSP permite). */
export function titleIconSvg(doc, id, color, size = 16) {
  const def = titleIcon(id), ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  for (const [k, v] of [['width', size], ['height', size], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(k, String(v));
  for (const [tag, attrs] of (def?.icon || AFRICAN_TREE)) {
    const node = doc.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'key') continue;
      node.setAttribute(ATTR[k] || k, color && v === 'currentColor' ? color : String(v));
    }
    svg.append(node);
  }
  return svg;
}
