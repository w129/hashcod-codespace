// YAML, CoffeeScript and Java in Jupyter's launcher («Other»), each with its original logo, and recognised by the file browser.
// After format-launcher (extensions/format-launcher) of the JupyterLab Launcher package the owner supplied (MIT): same commands and
// starter files, with the formats' own icons, file types registered so the files show their logo and open in the editor with
// syntax colouring. The owner chose Java instead of the package's .dua.
// Logos: YAML and CoffeeScript from Simple Icons (CC0; official colours #CB171E and #2F2625); Java from Devicon (MIT,
// icons/java/java-original.svg). The names and logos belong to their owners and only label their file types.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ILauncher } from '@jupyterlab/launcher';
import { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { coffeeSvg, javaSvg, yamlSvg } from './icons';

const yamlIcon = new LabIcon({ name: 'hashcod-formats:yaml', svgstr: yamlSvg });
const coffeeIcon = new LabIcon({ name: 'hashcod-formats:coffeescript', svgstr: coffeeSvg });
const javaIcon = new LabIcon({ name: 'hashcod-formats:java', svgstr: javaSvg });

interface Format {
  id: string;
  label: string;
  extension: string;
  extensions: string[];
  mimeType: string;
  icon: LabIcon;
  initial: string;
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
  }
];

async function createFile(app: JupyterFrontEnd, browser: IDefaultFileBrowser, format: Format): Promise<void> {
  const model = await app.serviceManager.contents.newUntitled({ path: browser.model.path || '', type: 'file', ext: format.extension });
  await app.serviceManager.contents.save(model.path, { type: 'file', format: 'text', content: format.initial });
  await app.commands.execute('docmanager:open', { path: model.path, factory: 'Editor' });
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@hashcod/jupyter-formats:plugin',
  description: 'YAML, CoffeeScript y Java en el lanzador, con sus iconos originales',
  autoStart: true,
  requires: [ILauncher, IDefaultFileBrowser],
  activate: (app: JupyterFrontEnd, launcher: ILauncher, browser: IDefaultFileBrowser): void => {
    FORMATS.forEach((format, index) => {
      // the file browser shows these files with their logo, and they open in the text editor
      app.docRegistry.addFileType({ name: `hashcod-${format.id}`, displayName: format.label.replace(/ File$/, ''), extensions: format.extensions,
        mimeTypes: [format.mimeType], icon: format.icon, fileFormat: 'text', contentType: 'file' }, ['Editor']);
      const command = `hashcod-formats:create-${format.id}`;
      app.commands.addCommand(command, {
        label: format.label,
        caption: `Crear un archivo ${format.extension} en la carpeta actual`,
        icon: format.icon,
        execute: () => createFile(app, browser, format)
      });
      launcher.add({ command, category: 'Other', rank: 60 + index });
    });
  }
};

export default plugin;
