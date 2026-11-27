// Catálogo de Hashcod Command: los comandos y las herramientas que abre. Lo comparten la consola (hashcod-command-language.js)
// y el Centro de información del menú Inicio (first-screen-branched-menu-build), sin el resto del lenguaje.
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
