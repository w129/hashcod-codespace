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
import { addSkillsEditor } from './skills-editor';
import { addKikumap } from './kikumap';
import { bunSvg, clojureSvg, coffeeSvg, composeSvg, dartSvg, handlebarsSvg, javaSvg, makefileSvg, shellSvg, dotenvSvg, gitSvg, logSvg, xmlSvg, juliaSvg, latexSvg, lessSvg, yamlSvg } from './icons';

// Original HTML5, CSS3 and TypeScript artwork from Devicon 2.16.0 (MIT).
const htmlIcon = new LabIcon({ name: 'hashcod-formats:html', svgstr: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 128 128\"><path fill=\"#E44D26\" d=\"M19.037 113.876L9.032 1.661h109.936l-10.016 112.198-45.019 12.48z\"/><path fill=\"#F16529\" d=\"M64 116.8l36.378-10.086 8.559-95.878H64z\"/><path fill=\"#EBEBEB\" d=\"M64 52.455H45.788L44.53 38.361H64V24.599H29.489l.33 3.692 3.382 37.927H64zm0 35.743l-.061.017-15.327-4.14-.979-10.975H33.816l1.928 21.609 28.193 7.826.063-.017z\"/><path fill=\"#fff\" d=\"M63.952 52.455v13.763h16.947l-1.597 17.849-15.35 4.143v14.319l28.215-7.82.207-2.325 3.234-36.233.335-3.696h-3.708zm0-27.856v13.762h33.244l.276-3.092.628-6.978.329-3.692z\"/></svg>" });
const cssIcon = new LabIcon({ name: 'hashcod-formats:css', svgstr: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 128 128\"><path fill=\"#1572B6\" d=\"M18.814 114.123L8.76 1.352h110.48l-10.064 112.754-45.243 12.543-45.119-12.526z\"/><path fill=\"#33A9DC\" d=\"M64.001 117.062l36.559-10.136 8.601-96.354h-45.16v106.49z\"/><path fill=\"#fff\" d=\"M64.001 51.429h18.302l1.264-14.163H64.001V23.435h34.682l-.332 3.711-3.4 38.114h-30.95V51.429z\"/><path fill=\"#EBEBEB\" d=\"M64.083 87.349l-.061.018-15.403-4.159-.985-11.031H33.752l1.937 21.717 28.331 7.863.063-.018v-14.39z\"/><path fill=\"#fff\" d=\"M81.127 64.675l-1.666 18.522-15.426 4.164v14.39l28.354-7.858.208-2.337 2.406-26.881H81.127z\"/><path fill=\"#EBEBEB\" d=\"M64.048 23.435v13.831H30.64l-.277-3.108-.63-7.012-.331-3.711h34.646zm-.047 27.996v13.831H48.792l-.277-3.108-.631-7.012-.33-3.711h16.447z\"/></svg>" });
const typescriptIcon = new LabIcon({ name: 'hashcod-formats:typescript', svgstr: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 128 128\"><path fill=\"#fff\" d=\"M22.67 47h99.67v73.67H22.67z\"/><path data-name=\"original\" fill=\"#007acc\" d=\"M1.5 63.91v62.5h125v-125H1.5zm100.73-5a15.56 15.56 0 017.82 4.5 20.58 20.58 0 013 4c0 .16-5.4 3.81-8.69 5.85-.12.08-.6-.44-1.13-1.23a7.09 7.09 0 00-5.87-3.53c-3.79-.26-6.23 1.73-6.21 5a4.58 4.58 0 00.54 2.34c.83 1.73 2.38 2.76 7.24 4.86 8.95 3.85 12.78 6.39 15.16 10 2.66 4 3.25 10.46 1.45 15.24-2 5.2-6.9 8.73-13.83 9.9a38.32 38.32 0 01-9.52-.1 23 23 0 01-12.72-6.63c-1.15-1.27-3.39-4.58-3.25-4.82a9.34 9.34 0 011.15-.73L82 101l3.59-2.08.75 1.11a16.78 16.78 0 004.74 4.54c4 2.1 9.46 1.81 12.16-.62a5.43 5.43 0 00.69-6.92c-1-1.39-3-2.56-8.59-5-6.45-2.78-9.23-4.5-11.77-7.24a16.48 16.48 0 01-3.43-6.25 25 25 0 01-.22-8c1.33-6.23 6-10.58 12.82-11.87a31.66 31.66 0 019.49.26zm-29.34 5.24v5.12H56.66v46.23H45.15V69.26H28.88v-5a49.19 49.19 0 01.12-5.17C29.08 59 39 59 51 59h21.83z\"/></svg>" });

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
    id: 'html', label: 'HTML File', extension: '.html', extensions: [], mimeType: 'text/html', icon: htmlIcon, register: false, fileName: 'index',
    initial: '<!doctype html>\n<html lang="es">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Mi página</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <h1>Mi página</h1>\n  <script src="main.ts"></script>\n</body>\n</html>\n'
  },
  {
    id: 'css', label: 'CSS File', extension: '.css', extensions: [], mimeType: 'text/css', icon: cssIcon, register: false, fileName: 'styles',
    initial: 'body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n'
  },
  {
    id: 'typescript', label: 'TypeScript File', extension: '.ts', extensions: [], mimeType: 'application/typescript', icon: typescriptIcon, register: false, fileName: 'main',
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
    launcher.add({ command: addSkillsEditor(app), category: 'Other', rank: 58 });   // the platform's MCSI skill-creation, in a tab
  }
};

export default [accountDrive, plugin];
