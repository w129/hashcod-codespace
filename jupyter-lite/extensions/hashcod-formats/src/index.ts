// YAML, CoffeeScript, Java, Julia, LESS, LaTeX, Bun, Clojure, Docker Compose, Dart, Handlebars, Shell Script, Makefile, dotenv, Git, log and XML in Jupyter's launcher («Other»), each with its original logo, and recognised by the file browser.
// After format-launcher (extensions/format-launcher) of the JupyterLab Launcher package the owner supplied (MIT): same commands and
// starter files, with the formats' own icons, file types registered so the files show their logo and open in the editor with
// syntax colouring. The owner chose Java instead of the package's .dua.
// Logos: YAML and CoffeeScript from Simple Icons (CC0; official colours #CB171E and #2F2625); Java from Devicon (MIT,
// icons/java/java-original.svg); Julia, LESS and LaTeX from Devicon 2.16.0 (MIT: julia-original, less-plain-wordmark,
// latex-original) and Bun, Clojure, Docker (for Compose, Docker's own tool), Dart and Handlebars from the same Devicon release
// (bun-original, clojure-original, docker-original, dart-original, handlebars-original); Shell Script with the GNU Bash logo
// (Devicon bash-original) and Makefile with the GNU head of the GNU Project, which makes GNU Make (Simple Icons «gnu», CC0,
// #A42E2B): Make has no logo of its own. dotenv from Simple Icons (CC0) in the project's yellow #ECD53F; Git and XML from Devicon
// (git-original, xml-original); .log files have no brand, so they get the «log» icon of Philipp Kief's Material Icon Theme (MIT, via
// the vscode-material-icons package). The names and logos belong to their owners and only label their file types.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ILauncher } from '@jupyterlab/launcher';
import { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { addJupyterSvr } from './jupyter-svr';
import { registerWorkspaceTokenization } from './send-workspace';
import { registerWebPreview } from './web-preview';
import accountDrive from './account-drive';
import { addOpencriptg } from './opencriptg';
import { addKikumap } from './kikumap';
import { bunSvg, clojureSvg, coffeeSvg, composeSvg, dartSvg, handlebarsSvg, javaSvg, makefileSvg, shellSvg, dotenvSvg, gitSvg, logSvg, xmlSvg, juliaSvg, latexSvg, lessSvg, yamlSvg } from './icons';

function webFormatIcon(id: string, color: string, label: string): LabIcon {
  return new LabIcon({ name: 'hashcod-formats:' + id, svgstr:
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="4" fill="${color}"/><text x="12" y="15" text-anchor="middle" fill="white" font-family="sans-serif" font-size="6" font-weight="bold">${label}</text></svg>` });
}

const cIcon = new LabIcon({
  name: 'hashcod-formats:c',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#3569a6" d="M12 1.5 21 6.7v10.6l-9 5.2-9-5.2V6.7z"/><path d="M15.6 9a4.7 4.7 0 1 0 0 6" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/></svg>'
});

const phpIcon = new LabIcon({
  name: 'hashcod-formats:php',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="11.5" ry="7.5" fill="#4f5b93"/><path d="m3.9 16 1.3-6.2h2.2c2 0 1.4 3.3-.5 3.3H4.5m5 1 .9-5.6m-.6 2.6h1.8c.8 0 1.1.5.9 1.2l-.4 1.8m1.9 1.9 1.3-6.2h2.2c2 0 1.4 3.3-.5 3.3h-2.4" transform="translate(.6)" fill="none" stroke="#fff" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>'
});

const rustIcon = new LabIcon({
  name: 'hashcod-formats:rust',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#a53f22" d="M10 2h4l.4 2.3 1.5.6 1.9-1.3 2.8 2.8-1.3 1.9.6 1.5 2.1.4v4l-2.1.4-.6 1.5 1.3 1.9-2.8 2.8-1.9-1.3-1.5.6L14 22h-4l-.4-1.9-1.5-.6-1.9 1.3-2.8-2.8 1.3-1.9-.6-1.5L2 14.2v-4l2.1-.4.6-1.5-1.3-1.9 2.8-2.8 1.9 1.3 1.5-.6z"/><path d="M9 17V7h3.5a2.6 2.6 0 0 1 0 5.2H9m3 0 3.5 4.8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
});

const yamlIcon = new LabIcon({ name: 'hashcod-formats:yaml', svgstr: yamlSvg });
const coffeeIcon = new LabIcon({ name: 'hashcod-formats:coffeescript', svgstr: coffeeSvg });
const javaIcon = new LabIcon({ name: 'hashcod-formats:java', svgstr: javaSvg });
const juliaIcon = new LabIcon({ name: 'hashcod-formats:julia', svgstr: juliaSvg });
const lessIcon = new LabIcon({ name: 'hashcod-formats:less', svgstr: lessSvg });
const latexIcon = new LabIcon({ name: 'hashcod-formats:latex', svgstr: latexSvg });
const bunIcon = new LabIcon({ name: 'hashcod-formats:bun', svgstr: bunSvg });
const clojureIcon = new LabIcon({ name: 'hashcod-formats:clojure', svgstr: clojureSvg });
const composeIcon = new LabIcon({ name: 'hashcod-formats:docker-compose', svgstr: composeSvg });
const dartIcon = new LabIcon({ name: 'hashcod-formats:dart', svgstr: dartSvg });
const handlebarsIcon = new LabIcon({ name: 'hashcod-formats:handlebars', svgstr: handlebarsSvg });
const shellIcon = new LabIcon({ name: 'hashcod-formats:shell', svgstr: shellSvg });
const makefileIcon = new LabIcon({ name: 'hashcod-formats:makefile', svgstr: makefileSvg });
const dotenvIcon = new LabIcon({ name: 'hashcod-formats:dotenv', svgstr: dotenvSvg });
const gitIcon = new LabIcon({ name: 'hashcod-formats:git', svgstr: gitSvg });
const logIcon = new LabIcon({ name: 'hashcod-formats:log', svgstr: logSvg });
const xmlIcon = new LabIcon({ name: 'hashcod-formats:xml', svgstr: xmlSvg });

interface Format {
  id: string;
  label: string;
  extension: string;
  extensions: string[];
  mimeType: string;
  icon: LabIcon;
  initial: string;
  /** false: only a launcher card (Bun writes TypeScript; .ts keeps JupyterLab's own TypeScript icon) */
  register?: boolean;
  /** files recognised by name rather than extension (compose.yaml), and the name a new one gets */
  pattern?: string;
  fileName?: string;
}

const FORMATS: Format[] = [
  {
    id: 'yaml', label: 'YAML File', extension: '.yaml', extensions: ['.yaml', '.yml'], mimeType: 'text/x-yaml', icon: yamlIcon,
    initial: '# Nuevo archivo YAML\nproyecto: mi-app\nversion: "1.0"\nautores:\n  - nombre: Tu nombre\n'
  },
  {
    id: 'coffeescript', label: 'CoffeeScript File', extension: '.coffee', extensions: ['.coffee'], mimeType: 'text/x-coffeescript', icon: coffeeIcon,
    initial: '# Nuevo archivo CoffeeScript\ncuadrado = (x) -> x * x\nconsole.log "Cuadrado de 5: #{cuadrado 5}"\n'
  },
  {
    id: 'java', label: 'Java File', extension: '.java', extensions: ['.java'], mimeType: 'text/x-java', icon: javaIcon,
    initial: '// Nuevo archivo Java\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println("Hola desde Java");\n    }\n}\n'
  },
  {
    id: 'julia', label: 'Julia File', extension: '.jl', extensions: ['.jl'], mimeType: 'text/x-julia', icon: juliaIcon,
    initial: '# Nuevo archivo Julia\nfunction cuadrado(x)\n    return x^2\nend\n\nprintln("Cuadrado de 5: ", cuadrado(5))\n'
  },
  {
    id: 'less', label: 'LESS File', extension: '.less', extensions: ['.less'], mimeType: 'text/x-less', icon: lessIcon,
    initial: '// Nuevo archivo LESS\n@color-marca: #2A4D80;\n@espacio: 16px;\n\n.tarjeta {\n  padding: @espacio;\n  color: @color-marca;\n  &:hover { color: darken(@color-marca, 10%); }\n}\n'
  },
  {
    id: 'latex', label: 'LaTeX File', extension: '.tex', extensions: ['.tex', '.ltx'], mimeType: 'text/x-latex', icon: latexIcon,
    initial: '% Nuevo documento LaTeX\n\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[spanish]{babel}\n\n\\title{Mi documento}\n\\author{Tu nombre}\n\n\\begin{document}\n\\maketitle\n\n\\section{Introducci\u00f3n}\nLa f\u00f3rmula de Euler: $e^{i\\pi} + 1 = 0$.\n\n\\end{document}\n'
  },
  {
    id: 'bun', label: 'Bun File', extension: '.ts', extensions: [], mimeType: 'application/typescript', icon: bunIcon, register: false,
    initial: '// Nuevo servidor con Bun (ejec\u00fatalo con: bun run untitled.ts)\nconst servidor = Bun.serve({\n  port: 3000,\n  fetch(peticion) {\n    return new Response("Hola desde Bun");\n  }\n});\n\nconsole.log(`Escuchando en ${servidor.url}`);\n'
  },
  {
    id: 'clojure', label: 'Clojure File', extension: '.clj', extensions: ['.clj', '.cljc', '.edn'], mimeType: 'text/x-clojure', icon: clojureIcon,
    initial: ';; Nuevo archivo Clojure\n(ns mi-app.core)\n\n(defn cuadrado [x]\n  (* x x))\n\n(println "Cuadrado de 5:" (cuadrado 5))\n'
  },
  {
    id: 'docker-compose', label: 'Docker Compose File', extension: '.yaml', extensions: [], mimeType: 'text/x-yaml', icon: composeIcon,
    pattern: '^(docker-)?compose([.-][\\w.-]+)?\\.ya?ml$', fileName: 'compose',
    initial: '# Nuevo archivo Docker Compose (docker compose up)\nservices:\n  web:\n    image: nginx:1.27-alpine\n    ports:\n      - "8080:80"\n  base-de-datos:\n    image: postgres:16-alpine\n    environment:\n      POSTGRES_PASSWORD: cambia-esto\n    volumes:\n      - datos:/var/lib/postgresql/data\n\nvolumes:\n  datos:\n'
  },
  {
    id: 'dart', label: 'Dart File', extension: '.dart', extensions: ['.dart'], mimeType: 'application/dart', icon: dartIcon,
    initial: '// Nuevo archivo Dart\nint cuadrado(int x) => x * x;\n\nvoid main() {\n  print(\'Cuadrado de 5: ${cuadrado(5)}\');\n}\n'
  },
  {
    id: 'handlebars', label: 'Handlebars File', extension: '.hbs', extensions: ['.hbs', '.handlebars'], mimeType: 'text/html', icon: handlebarsIcon,
    initial: '{{!-- Nueva plantilla Handlebars --}}\n<article class="tarjeta">\n  <h1>{{titulo}}</h1>\n  {{#if autor}}<p>Por {{autor}}</p>{{/if}}\n  <ul>\n    {{#each etiquetas}}\n      <li>{{this}}</li>\n    {{/each}}\n  </ul>\n</article>\n'
  },
  {
    id: 'shell', label: 'Shell Script File', extension: '.sh', extensions: ['.sh', '.bash', '.zsh'], mimeType: 'text/x-sh', icon: shellIcon,
    initial: '#!/usr/bin/env bash\n# Nuevo script de shell (ejec\u00fatalo con: bash untitled.sh)\nset -euo pipefail\n\nnombre="${1:-mundo}"\necho "Hola, $nombre"\n\nfor archivo in *; do\n  echo "- $archivo"\ndone\n'
  },
  {
    id: 'makefile', label: 'Makefile', extension: '', extensions: ['.mk'], mimeType: 'text/plain', icon: makefileIcon,
    pattern: '^(GNUmakefile|[Mm]akefile)(-\\d+)?$', fileName: 'Makefile',
    // recipe lines must start with a TAB, not spaces
    initial: '# Nuevo Makefile (ejec\u00fatalo con: make)\n.PHONY: todo limpiar\n\ntodo: saludo.txt\n\nsaludo.txt:\n\techo "Hola desde make" > $@\n\nlimpiar:\n\trm -f saludo.txt\n'
  },
  {
    // a dotfile: overrides.json turns on «show hidden files» so it appears in the file browser
    id: 'dotenv', label: 'dotenv File', extension: '', extensions: [], mimeType: 'text/x-properties', icon: dotenvIcon,
    pattern: '^\\.env([.-][\\w.-]+)?$', fileName: '.env',
    initial: '# Nuevo archivo .env: variables de entorno (NOMBRE=valor)\n# No subas este archivo a git: las claves reales van en los secretos de Railway o GitHub.\nAPP_NOMBRE=mi-app\nPUERTO=3000\nDATABASE_URL=postgres://usuario:contrase\u00f1a@localhost:5432/mi_base\n'
  },
  {
    id: 'git', label: 'Gitignore File', extension: '', extensions: [], mimeType: 'text/plain', icon: gitIcon,
    pattern: '^\\.git(ignore|attributes|modules|keep)([.-][\\w.-]+)?$', fileName: '.gitignore',
    initial: '# Nuevo .gitignore: lo que git no debe guardar\n.env\n.env.*\n!.env.example\nnode_modules/\n__pycache__/\n.ipynb_checkpoints/\n*.log\ndist/\n'
  },
  {
    id: 'log', label: 'Log File', extension: '.log', extensions: ['.log'], mimeType: 'text/plain', icon: logIcon,
    initial: '2026-01-01T09:00:00Z INFO  servidor iniciado en el puerto 3000\n2026-01-01T09:00:05Z WARN  la cach\u00e9 est\u00e1 vac\u00eda\n2026-01-01T09:01:12Z ERROR no se pudo conectar a la base de datos\n'
  },
  {
    id: 'xml', label: 'XML File', extension: '.xml', extensions: ['.xml', '.xsd', '.xsl'], mimeType: 'application/xml', icon: xmlIcon,
    initial: '<?xml version="1.0" encoding="UTF-8"?>\n<!-- Nuevo archivo XML -->\n<catalogo>\n  <libro id="1">\n    <titulo>Cien a\u00f1os de soledad</titulo>\n    <autor>Gabriel Garc\u00eda M\u00e1rquez</autor>\n  </libro>\n</catalogo>\n'
  },
  {
    id: 'c', label: 'C File', extension: '.c', extensions: ['.c'], mimeType: 'text/x-csrc', icon: cIcon,
    initial: "#include <stdio.h>\n\nint main(void) {\n    puts(\"Hola desde C\");\n    return 0;\n}\n"
  },
  {
    id: 'html', label: 'HTML File', extension: '.html', extensions: [], mimeType: 'text/html', icon: webFormatIcon('html', '#e34f26', 'HTML'), register: false, fileName: 'index',
    initial: '<!doctype html>\n<html lang="es">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Mi página</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <h1>Mi página</h1>\n  <script src="main.ts"></script>\n</body>\n</html>\n'
  },
  {
    id: 'css', label: 'CSS File', extension: '.css', extensions: [], mimeType: 'text/css', icon: webFormatIcon('css', '#1572b6', 'CSS'), register: false, fileName: 'styles',
    initial: 'body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n'
  },
  {
    id: 'typescript', label: 'TypeScript File', extension: '.ts', extensions: [], mimeType: 'application/typescript', icon: webFormatIcon('typescript', '#3178c6', 'TS'), register: false, fileName: 'main',
    initial: 'const title: string = "Mi página";\ndocument.querySelector("h1")?.setAttribute("title", title);\n'
  },
  {
    id: 'php', label: 'PHP File', extension: '.php', extensions: ['.php'], mimeType: 'application/x-httpd-php', icon: phpIcon,
    initial: "<?php\n\ndeclare(strict_types=1);\n\necho \"Hola desde PHP\", PHP_EOL;\n"
  },
  {
    id: 'rust', label: 'Rust File', extension: '.rs', extensions: ['.rs'], mimeType: 'text/x-rustsrc', icon: rustIcon,
    initial: "fn main() {\n    println!(\"Hola desde Rust\");\n}\n"
  }
];

async function createFile(app: JupyterFrontEnd, browser: IDefaultFileBrowser, format: Format): Promise<void> {
  const contents = app.serviceManager.contents;
  const dir = browser.model.path || '';
  let path: string;
  if (format.fileName) {   // a fixed name (compose.yaml), then compose-2.yaml, compose-3.yaml… never overwriting a file
    const listing = await contents.get(dir, { content: true });
    const taken = new Set<string>((listing.content as Array<{ name: string }>).map(item => item.name));
    let n = 1, name = format.fileName + format.extension;
    while (taken.has(name)) name = `${format.fileName}-${++n}${format.extension}`;
    path = dir ? `${dir}/${name}` : name;
  } else path = (await contents.newUntitled({ path: dir, type: 'file', ext: format.extension })).path;
  await contents.save(path, { type: 'file', format: 'text', content: format.initial });
  await app.commands.execute('docmanager:open', { path, factory: 'Editor' });
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@hashcod/jupyter-formats:plugin',
  description: 'YAML, CoffeeScript, Java, Julia, LESS, LaTeX, Bun, Clojure, Docker Compose, Dart, Handlebars, Shell Script, Makefile, dotenv, Git, log y XML en el lanzador, con sus iconos originales',
  autoStart: true,
  requires: [ILauncher, IDefaultFileBrowser],
  activate: (app: JupyterFrontEnd, launcher: ILauncher, browser: IDefaultFileBrowser): void => {
    registerWorkspaceTokenization(app);
    registerWebPreview(app, browser);
    FORMATS.forEach((format, index) => {
      // the file browser shows these files with their logo, and they open in the text editor
      if (format.register !== false) app.docRegistry.addFileType({ name: `hashcod-${format.id}`, displayName: format.label.replace(/ File$/, ''),
        extensions: format.extensions, ...(format.pattern ? { pattern: format.pattern } : {}),
        mimeTypes: [format.mimeType], icon: format.icon, fileFormat: 'text', contentType: 'file' }, ['Editor']);
      const command = `hashcod-formats:create-${format.id}`;
      app.commands.addCommand(command, {
        label: format.label,
        caption: format.fileName ? `Crear ${format.fileName}${format.extension} en la carpeta actual` : `Crear un archivo ${format.extension} en la carpeta actual`,
        icon: format.icon,
        execute: () => createFile(app, browser, format)
      });
      launcher.add({ command, category: 'Other', rank: 60 + index });
    });
    launcher.add({ command: addJupyterSvr(app, browser), category: 'Other', rank: 95 });
    launcher.add({ command: addKikumap(app), category: 'Other', rank: 96 });
    launcher.add({ command: addOpencriptg(app, () => browser.model.path), category: 'Other', rank: 59 });
  }
};

export default [accountDrive, plugin];
