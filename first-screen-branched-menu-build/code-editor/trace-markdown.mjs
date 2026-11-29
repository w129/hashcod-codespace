// A portable Markdown fenced block; no executable HTML or external assets.
export const TRACE_ICONS = {
 pencil:['Lápiz','M4 20l4-1L21 6l-4-4L4 15l-1 5ZM14 5l5 5'],
 search:['Buscar','M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6'],
 terminal:['Terminal','M3 5l7 7-7 7m10 0h8'],
 code:['Código','m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18'],
 folder:['Carpeta','M3 5h6l2 3h10v12H3Z'],
 file:['Archivo','M5 3h9l5 5v13H5Zm9 0v6h5'],
 database:['Base de datos','M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0Zm0 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0'],
 shield:['Escudo','m12 2 9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6Z'],
 lock:['Candado','M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3'],
 key:['Llave','M8 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm4 8 9 9m-4-4 3-3'],
 check:['Correcto','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM7 12l3 3 7-7'],
 alert:['Alerta','M12 3 22 21H2Zm0 6v5m0 3v1'],
 bug:['Error','M8 8 5 4m11 4 3-4M6 10h12v6a6 6 0 0 1-12 0Zm6 0v12M2 12h4m12 0h4M2 18h4m12 0h4'],
 zap:['Rayo','m13 2-9 12h7l-1 8 10-12h-8Z'],
 globe:['Globo','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20'],
 server:['Servidor','M3 3h18v7H3Zm0 11h18v7H3ZM6 6h1m-1 11h1'],
 branch:['Rama Git','M6 4a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm12 2a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM6 16a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM6 8v8m0-2c8 0 12-1 12-4'],
 package:['Paquete','m12 2 10 5v10l-10 5-10-5V7Zm0 10 10-5M12 12 2 7m10 5v10M7 4l10 5'],
 cpu:['Procesador','M6 6h12v12H6Zm3 3h6v6H9ZM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4'],
 settings:['Ajustes','M4 7h16M4 17h16M9 4v6m6 4v6'],
 book:['Libro','M3 4h8l1 2 1-2h8v16h-8l-1 2-1-2H3Zm9 2v14'],
 rocket:['Cohete','M5 15 9 6l12-3-3 12-9 4Zm4 4-5 2 1-6m10-6h2m-6 10 3 3 3-6'],
 layers:['Capas','m12 3 10 5-10 5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5'],
 circle:['Círculo','M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18'],
 heart:['Corazón','M12 21 3 12C-2 4 7 0 12 7c5-7 14-3 9 5Z'],
 flag:['Bandera','M5 22V3h14l-3 5 3 5H5'],
 star:['Estrella','m12 2 3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1Z'],
 clock:['Tiempo','M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 4v6l4 2'],
 link:['Enlace','m9 15 6-6M7 17l-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m7-1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0'],
 user:['Usuario','M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM4 21v-3a8 8 0 0 1 16 0v3'],
 "monitor":["Monitor","M3 4h18v12H3ZM12 16v4m-5 0h10"],
 "laptop":["Portátil","M5 4h14v12H5ZM5 16l-3 4h20l-3-4"],
 "smartphone":["Teléfono","M7 2h10v20H7ZM10 5h4m-3 14h2"],
 "tablet":["Tableta","M4 2h16v20H4ZM11 19h2"],
 "keyboard":["Teclado","M2 6h20v12H2ZM5 9h1m3 0h1m3 0h1m3 0h2M5 12h1m3 0h1m3 0h1m3 0h2M7 15h10"],
 "mouse":["Ratón","M7 10a5 5 0 0 1 10 0v6a5 5 0 0 1-10 0ZM12 5v6"],
 "wifi":["Wi-Fi","M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0m-11 4a6 6 0 0 1 8 0m-4 4h.01"],
 "bluetooth":["Bluetooth","M6 6l12 12-6 4V2l6 4L6 18"],
 "cloud":["Nube","M6 18a4 4 0 0 1-1-8 7 7 0 0 1 13-2 5 5 0 0 1 0 10Z"],
 "hard-drive":["Disco duro","M5 4h14l3 12v4H2v-4ZM2 16h20M6 18h1m3 0h1"],
 "usb":["USB","M12 22V3m-3 3 3-3 3 3M12 17l-6-5V8m6 6 6-5V6M4 6h4v4H4ZM16 2h4v4h-4Z"],
 "network":["Red","M9 2h6v6H9ZM2 16h6v6H2Zm14 0h6v6h-6ZM12 8v4M5 16v-4h14v4"],
 "binary":["Binario","M5 3h4v7H5ZM15 3v7m-2 0h4M5 14v7m-2 0h4m7-7h4v7h-4Z"],
 "fingerprint":["Huella digital","M4 12a8 8 0 0 1 16 0v5M7 19V12a5 5 0 0 1 10 0v7m-7 3v-10a2 2 0 0 1 4 0v9"],
 "scan":["Escáner","M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M3 12h18"],
 "shield-check":["Escudo verificado","M12 2l9 4v6q0 6-9 10-9-4-9-10V6ZM8 12l3 3 5-5"],
 "lock-open":["Candado abierto","M5 10h14v11H5Zm3 0V7a4 4 0 0 1 7-2m-3 9v3"],
 "eye":["Ojo","M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
 "eye-off":["Ojo oculto","M3 3l18 18M2 12s4-7 10-7c4 0 8 3 10 7l-3 4M6 17a10 10 0 0 0 10 1m-7-9a4 4 0 0 0 5 5"],
 "file-text":["Documento","M5 3h9l5 5v13H5Zm9 0v6h5M8 12h8m-8 4h8"],
 "file-plus":["Nuevo archivo","M5 3h9l5 5v13H5Zm9 0v6h5m-7 2v7m-3-3h6"],
 "file-minus":["Quitar archivo","M5 3h9l5 5v13H5Zm9 0v6h5m-10 6h6"],
 "file-check":["Archivo verificado","M5 3h9l5 5v13H5Zm9 0v6h5m-11 5 3 3 5-5"],
 "folder-open":["Carpeta abierta","M3 19V5h6l2 3h9v3M3 19l4-8h15l-4 8Z"],
 "folder-plus":["Nueva carpeta","M3 5h6l2 3h10v12H3Zm9 6v6m-3-3h6"],
 "clipboard":["Portapapeles","M9 3h6v4H9ZM9 5H5v16h14V5h-4"],
 "clipboard-list":["Lista de tareas","M9 3h6v4H9ZM9 5H5v16h14V5h-4M8 11h1m3 0h4m-8 4h1m3 0h4"],
 "copy":["Copiar","M8 8h13v13H8ZM5 16H3V3h13v2"],
 "scissors":["Tijeras","M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm2-7 12 12M8 16 20 4"],
 "trash":["Papelera","M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"],
 "archive":["Archivo comprimido","M3 3h18v5H3Zm2 5h14v13H5Zm4 4h6"],
 "download":["Descargar","M12 3v12m-5-5 5 5 5-5M3 17v4h18v-4"],
 "upload":["Subir","M12 16V3m-5 5 5-5 5 5M3 17v4h18v-4"],
 "save":["Guardar","M3 3h15l3 3v15H3Zm4 0v6h10V3M7 21v-8h10v8"],
 "printer":["Impresora","M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6Zm11-3h1"],
 "calendar":["Calendario","M3 5h18v16H3ZM7 2v6m10-6v6M3 10h18m-14 4h2m3 0h2m3 0h1"],
 "timer":["Temporizador","M9 2h6m-3 0v3m6 2 2-2M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 4v5l3 2"],
 "hourglass":["Reloj de arena","M5 3h14M5 21h14M7 3v4l5 5-5 5v4m10-18v4l-5 5 5 5v4"],
 "bell":["Campana","M5 17h14l-2-4V8a5 5 0 0 0-10 0v5Zm5 3a2 2 0 0 0 4 0"],
 "alarm":["Alarma","M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 3v5l3 2M3 3l4 3m14-3-4 3M6 20l-2 2m14-2 2 2"],
 "mail":["Correo","M3 5h18v14H3Zm0 0 9 8 9-8"],
 "message":["Mensaje","M3 4h18v13H9l-6 4Zm4 5h10m-10 4h7"],
 "send":["Enviar","M2 3l20 9-20 9 4-9Zm4 9h16"],
 "inbox":["Bandeja","M5 4h14l3 11v5H2v-5Zm-3 11h6l2 3h4l2-3h6"],
 "at-sign":["Arroba","M12 3a9 9 0 1 0 4 17M16 8v6a2 2 0 0 0 4 0V9M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
 "hash":["Numeral","M9 3 5 21M19 3l-4 18M3 9h18M2 15h18"],
 "users":["Usuarios","M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8 1a4 4 0 0 1 0 7M2 21v-3a7 7 0 0 1 14 0v3m2-7a5 5 0 0 1 4 5v2"],
 "user-plus":["Agregar usuario","M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM2 21v-3a7 7 0 0 1 14 0v3m3-11v8m-4-4h8"],
 "id-card":["Identificación","M2 5h20v14H2Zm7 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm-4 8a4 4 0 0 1 8 0m2-7h4m-4 4h4"],
 "briefcase":["Maletín","M3 7h18v13H3Zm5 0V3h8v4M3 12h18m-11 0v3h4v-3"],
 "home":["Casa","M2 10l10-8 10 8M5 9v12h14V9m-10 12v-7h6v7"],
 "building":["Edificio","M4 21V3h12v18m0-12h4v12M2 21h20M7 7h2m3 0h1M7 11h2m3 0h1m-6 4h2m3 0h1m-4 6v-3h3v3"],
 "map-pin":["Ubicación","M12 22s-8-8-8-13a8 8 0 0 1 16 0c0 5-8 13-8 13Zm0-16a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
 "compass":["Brújula","M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm5 5-3 7-7 3 3-7Z"],
 "map":["Mapa","M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3Zm6-3v17m6-14v17"],
 "navigation":["Navegación","M3 11l18-8-8 18-2-8Z"],
 "camera":["Cámara","M3 6h5l2-3h4l2 3h5v15H3Zm9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
 "image":["Imagen","M3 3h18v18H3Zm5 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 18l6-5 4 4 4-6 4 5"],
 "video":["Vídeo","M3 5h13v14H3Zm13 4 6-4v14l-6-4"],
 "film":["Película","M3 3h18v18H3ZM7 3v18m10-18v18M3 8h4m-4 8h4m10-8h4m-4 8h4"],
 "music":["Música","M9 18V5l11-3v13M9 18a3 3 0 1 0-3 3 3 3 0 0 0 3-3Zm11-3a3 3 0 1 0-3 3 3 3 0 0 0 3-3ZM9 9l11-3"],
 "headphones":["Auriculares","M3 13v-2a9 9 0 0 1 18 0v2M3 12h5v8H5a2 2 0 0 1-2-2Zm18 0h-5v8h3a2 2 0 0 0 2-2Z"],
 "mic":["Micrófono","M9 3a3 3 0 0 1 6 0v9a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"],
 "volume":["Volumen","M3 9h4l6-5v16l-6-5H3Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"],
 "play":["Reproducir","M6 3l15 9-15 9Z"],
 "pause":["Pausar","M6 4h4v16H6Zm8 0h4v16h-4Z"],
 "stop":["Detener","M5 5h14v14H5Z"],
 "chart-bar":["Gráfico de barras","M3 3v18h18M7 17v-5m5 5V7m5 10V3"],
 "chart-line":["Gráfico lineal","M3 3v18h18M6 15l5-6 4 3 6-7"],
 "chart-pie":["Gráfico circular","M12 2v10h10M10 4a9 9 0 1 0 10 10H10Zm4-2a10 10 0 0 1 8 8h-8Z"],
 "trending-up":["Tendencia ascendente","M2 18l7-7 4 4 9-9m-6 0h6v6"],
 "trending-down":["Tendencia descendente","M2 6l7 7 4-4 9 9m-6 0h6v-6"],
 "calculator":["Calculadora","M5 2h14v20H5Zm3 4h8v4H8Zm0 8h1m3 0h1m3 0h1m-9 4h1m3 0h1m3 0h1"],
 "coins":["Monedas","M8 3a6 3 0 1 0 0 6 6 3 0 0 0 0-6ZM2 6v7a6 3 0 0 0 8 3m0-4a6 3 0 1 0 12 0 6 3 0 0 0-12 0Zm0 0v6a6 3 0 0 0 12 0v-6"],
 "wallet":["Cartera","M3 5h17v15H3Zm17 4h-6v7h6m-3-3h.01"],
 "credit-card":["Tarjeta","M2 5h20v14H2Zm0 5h20m-16 5h4"],
 "receipt":["Recibo","M5 2l3 2 4-2 4 2 3-2v20l-3-2-4 2-4-2-3 2ZM8 8h8m-8 4h8m-8 4h5"],
 "shopping-cart":["Carrito","M2 3h3l3 12h11l3-8H6m3 11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm9 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"],
 "tag":["Etiqueta","M3 3h8l11 11-8 8L3 11Zm4 3h.01"],
 "gift":["Regalo","M3 8h18v4H3Zm2 4v9h14v-9M12 8v13M12 8C2 8 5-1 10 5Zm0 0c10 0 7-9 2-3Z"],
 "flask":["Matraz","M9 3h6m-5 0v7L4 20h16l-6-10V3M8 14h8"],
 "test-tube":["Tubo de ensayo","M14 3l7 7m-6-6L4 15a4 4 0 0 0 5 5L20 9m-12 2 5 5"],
 "atom":["Átomo","M12 2a4 10 0 1 0 0 20 4 10 0 0 0 0-20Zm-9 5c-3 5 14 15 18 10S6 2 3 7Zm0 10c3 5 20-5 18-10S0 12 3 17Zm9-5h.01"],
 "lightbulb":["Bombilla","M9 18h6m-5 4h4M8 15a7 7 0 1 1 8 0l-1 3H9Z"],
 "magnet":["Imán","M4 3h5v9a3 3 0 0 0 6 0V3h5v9a8 8 0 0 1-16 0Zm0 4h5m6 0h5"],
 "microscope":["Microscopio","M10 3l4-1 3 8-4 2Zm3 9a6 6 0 1 1-7 6m-2 3h16M8 15h7"],
 "dna":["ADN","M4 3c0 7 16 11 16 18M20 3C20 10 4 14 4 21M6 7h12M8 10h8m-8 4h8M6 17h12"],
 "bookmarks":["Marcador","M6 3h12v18l-6-4-6 4Z"],
 "graduation":["Graduación","M2 9l10-5 10 5-10 5Zm4 2v6l6 3 6-3v-6m4-2v9"],
 "puzzle":["Rompecabezas","M3 3h7a3 3 0 1 0 6 0h5v7a3 3 0 1 0 0 6v5h-7a3 3 0 1 0-6 0H3v-7a3 3 0 1 0 0-6Z"],
 "target":["Objetivo","M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 4a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"],
 "award":["Premio","M12 2a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-5 12-3 8 8-4 8 4-3-8"],
 "trophy":["Trofeo","M7 3h10v6a5 5 0 0 1-10 0ZM7 5H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4m-5 2v5m-5 2h10"],
 "diamond":["Diamante","M3 9l5-6h8l5 6-9 13Zm0 0h18M8 3l4 19 4-19"],
 "hexagon":["Hexágono","M12 2l9 5v10l-9 5-9-5V7Z"],
 "triangle":["Triángulo","M12 3l10 18H2Z"],
 "workflow":["Flujo de trabajo","M3 3h7v7H3Zm11 11h7v7h-7ZM6 10v7h8m-4-3 4 3-4 3"],
 "git-commit":["Commit Git","M2 12h6m8 0h6m-10-4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
 "git-merge":["Fusionar Git","M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm12 13a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM6 7v8c0 3 3 3 10 3m-10-9c0 4 3 7 10 7"],
 "git-pull-request":["Solicitud Git","M5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm14 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM5 7v10M19 17V9a5 5 0 0 0-5-5m0-3-4 3 4 3"],
 };
export const TRACE_COLORS = {default:['Predeterminado','#a3a3a3'],gray:['Gris','#71717a'],black:['Negro','#000000'],red:['Rojo','#ef4444'],orange:['Naranja','#f97316'],yellow:['Amarillo','#eab308'],green:['Verde','#22c55e'],cyan:['Cian','#06b6d4'],blue:['Azul','#3b82f6'],purple:['Morado','#a855f7'],pink:['Rosa','#ec4899']};
export const TRACE_LANGUAGES=['text','typescript','javascript','python','bash','json','html','css','sql','c','cpp','java','rust','go','php','yaml','markdown','diff'];
export const TRACE_STATES=['normal','running','success','error'];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const str=(s,n)=>typeof s==='string'?s.slice(0,n):'';
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id);
const separator='---code---';
export function normalizeMdTrace(b={}) {
 return {id:validId(b.id)?b.id:'trace',icon:own(TRACE_ICONS,b.icon)?b.icon:'pencil',color:own(TRACE_COLORS,b.color)?b.color:'default',status:TRACE_STATES.includes(b.status)?b.status:'normal',language:TRACE_LANGUAGES.includes(b.language)?b.language:'text',diff:b.diff===true,open:b.open!==false,title:str(b.title,240).replace(/[\r\n]/g,' '),description:str(b.description,4000).replace(/\r\n?/g,'\n'),code:str(b.code,16000).replace(/\r\n?/g,'\n')};
}
export function parseTraceBody(body) {
 const nl=body.indexOf('\n'); if(nl<0)return null;
 let meta;try{meta=JSON.parse(body.slice(0,nl));}catch{return null;}
 if(!meta||!validId(meta.id))return null;
 const lines=body.slice(nl+1).split('\n');
 const title=lines.shift()||'';
 const cut=lines.indexOf(separator);
 if(cut<0)return null;
 const description=lines.slice(0,cut).map(l=>l==='\\'+separator?separator:l.startsWith('\\\\')?l.slice(1):l).join('\n');
 return normalizeMdTrace({...meta,title,description,code:lines.slice(cut+1).join('\n')});
}
export function serializeMdTrace(value) {
 const {title,description,code,...meta}=normalizeMdTrace(value);
 const escaped=description?description.split('\n').map(l=>l===separator||l.startsWith('\\')?'\\'+l:l).join('\n')+'\n':'';
 const body=JSON.stringify(meta)+'\n'+title+'\n'+escaped+separator+'\n'+code;
 let n=3;for(const m of body.matchAll(/~+/g))n=Math.max(n,m[0].length+1);
 const fence='~'.repeat(n);
 return fence+'hashcod-trace\n'+body+'\n'+fence;
}
export function findMdTraces(doc) {
 const rows=doc.match(/[^\n]*\n|[^\n]+$/g)||[];let pos=0,fence=null;const result=[];
 for(const row of rows){
 const line=row.replace(/\r?\n$/,'');const from=pos;pos+=row.length;
 if(fence){const m=/^ {0,3}([~`]{3,})[ \t]*$/.exec(line);
 if(m&&m[1][0]===fence.char&&m[1].length>=fence.len&&[...m[1]].every(c=>c===fence.char)){
 if(fence.trace){const body=doc.slice(fence.body,from).replace(/\r?\n$/,'').replace(/\r\n/g,'\n');const block=parseTraceBody(body);if(block)result.push({block,from:fence.from,to:from+line.length});}fence=null;}continue;}
 const m=/^ {0,3}(~{3,}|`{3,})(.*)$/.exec(line);
 if(m)fence={char:m[1][0],len:m[1].length,trace:m[2].trim()==='hashcod-trace',body:pos,from};
 }
 return result;
}
export function editMdTrace(doc,id,patch){
 const matches=findMdTraces(doc).filter(x=>x.block.id===id);
 if(matches.length!==1)return null;
 const {block,from,to}=matches[0];return {from,to,insert:serializeMdTrace({...block,...patch,id})};
}
export function legacyTraceMarkdown(blocks){
 return (Array.isArray(blocks)?blocks:[]).map(b=>serializeMdTrace({...b,icon:({edit:'pencil',search:'search',terminal:'terminal'})[b.kind]||'pencil'})).join('\n\n');
}
