import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget, Notification, ToolbarButton } from '@jupyterlab/apputils';
import { PageConfig } from '@jupyterlab/coreutils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import type { Contents } from '@jupyterlab/services';
import { runIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const command = 'hashcod-formats:preview-web';
const entryPattern = /\.(?:html?|php)$/i;
const allowed = /\.(?:html?|php|css|[cm]?js|ts|json|png|jpe?g|gif|webp|svg|ico|woff2?)$/i;
const binary = /\.(?:png|jpe?g|gif|webp|ico|woff2?)$/i;

async function collect(contents: Contents.IManager, root: string) {
  const assets: Record<string, { content: string; base64: boolean }> = Object.create(null);
  const dirs = [root];
  let total = 0, count = 0;
  while (dirs.length) {
    const dir = dirs.pop()!;
    const listing = await contents.get(dir, { content: true });
    for (const item of listing.content as Contents.IModel[]) {
      const path = root ? item.path.slice(root.length + 1) : item.path;
      if ((root && !item.path.startsWith(root + '/')) || path.includes('\\') ||
        path.split('/').some(name => !name || name.startsWith('.')) || /(?:^|\/)node_modules\//.test(path)) continue;
      if (++count > 400) throw new Error('Abre el archivo desde una carpeta de proyecto con hasta 400 elementos.');
      if (item.type === 'directory' && item.name !== 'node_modules') dirs.push(item.path);
      if (item.type === 'directory' || !allowed.test(path)) continue;
      const base64 = binary.test(path);
      const model = await contents.get(item.path, { content: true, format: base64 ? 'base64' : 'text' });
      if (typeof model.content !== 'string') throw new Error('No se pudo leer ' + path);
      total += model.content.length;
      if (total > 8 * 1024 * 1024) throw new Error('Los recursos de la vista previa superan 8 MB.');
      assets[path] = { content: model.content, base64 };
    }
  }
  return assets;
}

export function registerWebPreview(app: JupyterFrontEnd, browser: IDefaultFileBrowser) {
  let currentPreview: MainAreaWidget<Widget> | undefined;
  let running = false;
  app.commands.addCommand(command, {
    label: 'Lanzar HTML o PHP',
    icon: runIcon,
    execute: async () => {
      if (running) return;
      running = true;
      try {
        if (app.commands.hasCommand('docmanager:save')) await app.commands.execute('docmanager:save');
        const contents = app.serviceManager.contents;
        const active = (app.shell.currentWidget as Widget & { context?: { path: string } } | null)?.context?.path;
        const selected = browser.selectedItems().next().value as Contents.IModel | undefined;
        const dir = browser.model.path || '';
        const candidates = [
          active,
          selected?.path,
          ...(dir ? [dir + '/index.html', dir + '/index.php'] : ['index.html', 'index.php'])
        ];
        let entry = '';
        for (const path of candidates) {
          if (path && entryPattern.test(path) && await contents.get(path, { content: false }).then(() => true, () => false)) {
            entry = path; break;
          }
        }
        if (!entry) throw new Error('Abre o selecciona un archivo HTML o PHP en el explorador.');
        const root = dir && entry.startsWith(dir + '/') ? dir : entry.split('/').slice(0, -1).join('/');
        const assets = await collect(contents, root);
        const entryName = root ? entry.slice(root.length + 1) : entry;
        if (!assets[entryName]) throw new Error('El archivo seleccionado queda fuera de la vista previa.');
        const base = PageConfig.getBaseUrl().replace(/\/$/, '');
        const runtime = base + '/extensions/@hashcod/jupyter-formats/static/web-preview/';
        const worker = new Worker(runtime + 'worker.mjs', { type: 'module' });
        const panel = new Widget();
        panel.node.style.display = 'flex';
        panel.node.style.flexDirection = 'column';
        const frame = document.createElement('iframe');
        frame.title = 'Vista previa web de ' + entry;
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.style.cssText = 'width:100%;flex:1;border:0;background:#fff';
        frame.src = base + '/web-preview-frame';
        const channel = new MessageChannel();
        let attached = false;
        const timers = new Map<number, number>();
        channel.port1.onmessage = ({ data }) => {
          if (!data || !Number.isSafeInteger(data.id)) return;
          const compile = typeof data.typescript === 'string' && data.typescript.length <= 512 * 1024;
          const runPhp = typeof data.url === 'string' && data.url.length <= 4096 &&
            (data.method === 'GET' || data.method === 'POST') &&
            (data.body == null || (typeof data.body === 'string' && data.body.length <= 256 * 1024));
          if (!compile && !runPhp) {
            channel.port1.postMessage({ id: data.id, error: 'Solicitud de vista previa no válida.' });
            return;
          }
          if (timers.has(data.id) || timers.size >= 4) return;
          timers.set(data.id, window.setTimeout(() => {
            worker.terminate();
            for (const [id, timer] of timers) {
              clearTimeout(timer);
              channel.port1.postMessage({ id, error: 'PHP excedió el tiempo de ejecución. Vuelve a lanzar la vista previa.' });
            }
            timers.clear();
          }, 30000));
          worker.postMessage({ id: data.id, typescript: compile ? data.typescript : undefined, url: data.url, method: data.method, body: data.body, type: data.type });
        };
        worker.onmessage = ({ data }) => {
          clearTimeout(timers.get(data.id));
          timers.delete(data.id);
          channel.port1.postMessage(data);
        };
        worker.onerror = () => {
          for (const [id, timer] of timers) {
            clearTimeout(timer);
            channel.port1.postMessage({ id, error: 'No se pudo cargar el motor PHP.' });
          }
          timers.clear();
        };
        const phpFiles: Record<string, string> = Object.create(null);
        const viewAssets: typeof assets = Object.create(null);
        for (const [path, file] of Object.entries(assets)) {
          if (/\.php$/i.test(path)) phpFiles[path] = file.content;
          else viewAssets[path] = file;
        }
        worker.postMessage({ files: phpFiles });
        frame.onload = () => {
          if (attached) return;
          attached = true;
          frame.contentWindow?.postMessage({ entry: entryName, assets: viewAssets }, '*', [channel.port2]);
        };
        panel.node.append(frame);
        panel.disposed.connect(() => {
          worker.terminate();
          for (const timer of timers.values()) clearTimeout(timer);
          channel.port1.close();
        });
        currentPreview?.dispose();
        currentPreview = new MainAreaWidget({ content: panel });
        currentPreview.id = 'hashcod-web-preview';
        currentPreview.title.label = 'Vista previa · ' + entryName;
        currentPreview.title.closable = true;
        app.shell.add(currentPreview, 'main');
        app.shell.activateById(currentPreview.id);
      } catch (error) {
        Notification.error(error instanceof Error ? error.message : 'No se pudo lanzar la vista previa.', { autoClose: false });
      } finally { running = false; }
    }
  });
  const button = new ToolbarButton({ icon: runIcon, tooltip: 'Lanzar HTML o PHP', onClick: () => { void app.commands.execute(command); } });
  app.shell.add(button, 'top', { rank: 150 });
}
