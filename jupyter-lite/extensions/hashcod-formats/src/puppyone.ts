import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const OPEN = 'hashcod-formats:puppyone';
const icon = new LabIcon({
  name: 'hashcod-formats:puppyone-workspace',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#258353" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6l2 2h10v11H3zM8 14l4-2 4 2v2l-4 2-4-2zM12 14v4"/></svg>'
});

function element<K extends keyof HTMLElementTagNameMap>(tag: K, label = '') {
  const node = document.createElement(tag);
  node.textContent = label;
  return node;
}

export function addPuppyoneWorkspace(app: JupyterFrontEnd, browser: IDefaultFileBrowser): string {
  let panel: MainAreaWidget<Widget> | undefined;
  app.commands.addCommand(OPEN, {
    label: 'Jupyter SVR',
    caption: 'Prepara archivos de Jupyter para compartir con PuppyOne',
    icon,
    execute: () => {
      if (panel && !panel.isDisposed) {
        app.shell.activateById(panel.id);
        return;
      }

      const contents = app.serviceManager.contents;
      const widget = new Widget();
      widget.addClass('ocg-panel');
      const heading = element('header');
      heading.className = 'ocg-head';
      icon.element({ container: heading, width: '32px', height: '32px' });
      heading.append(element('h2', 'Jupyter SVR'));
      const description = element('p', 'Prepara archivos de Jupyter MFA para abrirlos en PuppyOne. Las copias se guardan en la misma carpeta del notebook o archivo original.');
      const folder = element('p');
      const files = element('select');
      files.setAttribute('aria-label', 'Archivo de Jupyter');
      const status = element('p');
      status.setAttribute('role', 'status');
      const actions = element('div');
      actions.className = 'ocg-row';
      const cloud = element('a', 'Abrir PuppyOne Cloud');
      cloud.href = 'https://www.puppyone.ai';
      cloud.target = '_blank';
      cloud.rel = 'noopener noreferrer';

      function button(label: string) {
        const control = element('button', label);
        control.type = 'button';
        control.className = 'ocg-btn';
        return control;
      }

      const refresh = button('Cargar carpeta actual');
      const open = button('Abrir en Jupyter');
      const copy = button('Guardar copia local');
      const download = button('Descargar para PuppyOne');
      let busy = false;

      function updateControls() {
        refresh.disabled = files.disabled = busy;
        open.disabled = copy.disabled = download.disabled = busy || !files.value;
      }

      async function perform(operation: () => Promise<void>) {
        if (busy) return;
        busy = true;
        status.textContent = '';
        updateControls();
        try {
          await operation();
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
          busy = false;
          updateControls();
        }
      }

      async function load(path: string, selected = '') {
        folder.textContent = 'Carpeta: ' + (path || '/');
        files.replaceChildren();
        const listing = await contents.get(path, { content: true });
        if (listing.type !== 'directory' || !Array.isArray(listing.content)) {
          throw new Error('Jupyter no pudo listar esta carpeta.');
        }
        for (const item of listing.content) {
          if (item.type === 'notebook' || item.type === 'file') {
            files.append(new Option(item.name, item.path));
          }
        }
        if (selected) files.value = selected;
        if (!files.options.length) status.textContent = 'La carpeta está vacía.';
      }

      refresh.onclick = () => void perform(() => load(browser.model.path));
      files.onchange = updateControls;
      open.onclick = () => void perform(async () => {
        await app.commands.execute('docmanager:open', { path: files.value });
      });
      copy.onclick = () => void perform(async () => {
        const source = await contents.get(files.value, { content: true });
        if (source.content === null || source.content === undefined || !source.format) {
          throw new Error('Jupyter no devolvió el contenido del archivo guardado.');
        }
        const directory = source.path.slice(0, Math.max(0, source.path.lastIndexOf('/')));
        const dot = source.name.lastIndexOf('.');
        const extension = dot > 0 ? source.name.slice(dot) : '';
        const draft = await contents.newUntitled({
          path: directory, type: source.type, ...(source.type === 'file' && extension ? { ext: extension } : {})
        });
        try {
          await contents.save(draft.path, { type: source.type, format: source.format, content: source.content });
        } catch (error) {
          try { await contents.delete(draft.path); } catch {
            throw new Error('No se pudo guardar la copia. Revisa el archivo temporal ' + draft.name + '.');
          }
          throw error;
        }
        await load(directory, draft.path);
        status.textContent = 'Copia guardada: ' + draft.name;
      });
      download.onclick = () => void perform(async () => {
        await browser.model.download(files.value);
      });
      actions.append(refresh, open, copy, download);
      widget.node.append(heading, description, folder, files, actions, cloud, status);
      panel = new MainAreaWidget({ content: widget });
      panel.id = OPEN;
      panel.title.label = 'Jupyter SVR';
      panel.title.icon = icon;
      app.shell.add(panel, 'main');
      app.shell.activateById(panel.id);
      void perform(() => load(browser.model.path));
    }
  });
  return OPEN;
}
