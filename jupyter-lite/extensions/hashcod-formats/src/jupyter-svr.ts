import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const OPEN = 'hashcod-formats:jupyter-svr';
const icon = new LabIcon({
  name: 'hashcod-formats:jupyter-svr',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#258353" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6l2 2h10v11H3zM8 14l4-2 4 2v2l-4 2-4-2zM12 14v4"/></svg>'
});

type Version = {
  id?: number;
  path: string;
  date: number;
  type: 'file' | 'notebook';
  format: 'text' | 'base64' | 'json';
  content: unknown;
};

async function versions<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hashcod-jupyter-svr', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('versions', { keyPath: 'id', autoIncrement: true }).createIndex('path', 'path');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('versions', mode);
      const request = operation(tx.objectStore('versions'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || new Error('La operación de historial se interrumpió.'));
    });
  } finally {
    db.close();
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, label = '') {
  const node = document.createElement(tag);
  node.textContent = label;
  return node;
}

export function addJupyterSvr(app: JupyterFrontEnd, browser: IDefaultFileBrowser): string {
  let panel: MainAreaWidget<Widget> | undefined;
  app.commands.addCommand(OPEN, {
    label: 'Jupyter SVR',
    caption: 'Explora archivos y conserva versiones de tu trabajo',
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
      const folderLabel = element('p');
      const files = element('select');
      files.setAttribute('aria-label', 'Archivo de Jupyter');
      const history = element('select');
      history.setAttribute('aria-label', 'Versiones del archivo');
      const status = element('p');
      status.setAttribute('role', 'status');
      let folder = browser.model.path;
      let busy = false;

      function button(label: string) {
        const control = element('button', label);
        control.type = 'button';
        control.className = 'ocg-btn';
        return control;
      }

      const refresh = button('Carpeta del explorador');
      const up = button('Carpeta superior');
      const open = button('Abrir');
      const createFolder = button('Nueva carpeta');
      const createFile = button('Nuevo archivo de texto');
      const save = button('Guardar versión');
      const restore = button('Restaurar como copia');
      const download = button('Descargar');

      function updateControls() {
        files.disabled = history.disabled = refresh.disabled = createFolder.disabled = createFile.disabled = busy;
        up.disabled = busy || !folder;
        open.disabled = busy || !files.value;
        save.disabled = download.disabled = busy || !files.value || files.selectedOptions[0]?.dataset.directory === 'true';
        restore.disabled = busy || !history.value;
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

      async function loadHistory() {
        history.replaceChildren(new Option('Selecciona una versión', ''));
        if (!files.value || files.selectedOptions[0]?.dataset.directory === 'true') return;
        const keys = await versions<IDBValidKey[]>('readonly', store => store.index('path').getAllKeys(files.value));
        for (const key of keys.reverse()) {
          history.append(new Option('Versión #' + key, String(key)));
        }
      }

      function parent(path: string) {
        const slash = path.lastIndexOf('/');
        return slash < 0 ? (path.includes(':') ? path.split(':')[0] + ':' : '') : path.slice(0, slash);
      }

      async function load(path: string, selected = '') {
        const listing = await contents.get(path, { content: true });
        if (listing.type !== 'directory' || !Array.isArray(listing.content)) {
          throw new Error('Jupyter no pudo listar esta carpeta.');
        }
        folder = path;
        folderLabel.textContent = 'Carpeta: ' + (path || '/');
        files.replaceChildren(new Option('Selecciona un archivo o carpeta', ''));
        for (const item of listing.content) {
          if (!['directory', 'notebook', 'file'].includes(item.type)) continue;
          const option = new Option(item.type === 'directory' ? item.name + '/' : item.name, item.path);
          option.dataset.directory = String(item.type === 'directory');
          files.append(option);
        }
        files.value = selected;
        await loadHistory();
      }

      refresh.onclick = () => void perform(() => load(browser.model.path));
      up.onclick = () => void perform(() => load(parent(folder)));
      files.onchange = () => void perform(loadHistory);
      history.onchange = updateControls;
      open.onclick = () => void perform(async () => {
        if (files.selectedOptions[0]?.dataset.directory === 'true') await load(files.value);
        else await app.commands.execute('docmanager:open', { path: files.value });
      });
      createFolder.onclick = () => void perform(async () => {
        const draft = await contents.newUntitled({ path: folder, type: 'directory' });
        await load(folder, draft.path);
        status.textContent = 'Carpeta creada: ' + draft.name;
      });
      createFile.onclick = () => void perform(async () => {
        const draft = await contents.newUntitled({ path: folder, type: 'file', ext: '.txt' });
        await load(folder, draft.path);
        await app.commands.execute('docmanager:open', { path: draft.path });
      });
      save.onclick = () => void perform(async () => {
        const source = await contents.get(files.value, { content: true });
        if ((source.type !== 'file' && source.type !== 'notebook') || source.content == null || !source.format) {
          throw new Error('Jupyter no devolvió el contenido guardado.');
        }
        await versions('readwrite', store => store.add({
          path: source.path, date: Date.now(), type: source.type, format: source.format, content: source.content
        }));
        await loadHistory();
        status.textContent = 'Versión guardada en este navegador.';
      });
      restore.onclick = () => void perform(async () => {
        const version = await versions<Version | undefined>('readonly', store => store.get(Number(history.value)));
        if (!version || version.path !== files.value) throw new Error('La versión seleccionada ya no está disponible.');
        const filename = version.path.split('/').pop() || '';
        const dot = filename.lastIndexOf('.');
        const draft = await contents.newUntitled({
          path: parent(version.path), type: version.type,
          ...(version.type === 'file' && dot > 0 ? { ext: filename.slice(dot) } : {})
        });
        try {
          await contents.save(draft.path, { type: version.type, format: version.format, content: version.content });
        } catch (error) {
          try { await contents.delete(draft.path); } catch {
            throw new Error('No se pudo restaurar. Revisa el archivo temporal ' + draft.name + '.');
          }
          throw error;
        }
        await load(parent(draft.path), draft.path);
        status.textContent = 'Versión restaurada como ' + draft.name + '.';
      });
      download.onclick = () => void perform(() => browser.model.download(files.value));
      const actions = element('div');
      actions.className = 'ocg-row';
      actions.append(refresh, up, createFolder, createFile, open, download);
      const versionActions = element('div');
      versionActions.className = 'ocg-row';
      versionActions.append(save, history, restore);
      widget.node.append(heading, folderLabel, files, actions, element('h3', 'Historial de versiones'),
        element('p', 'Guarda el archivo en Jupyter antes de guardar una versión. El historial se conserva en este navegador.'),
        versionActions, status);
      panel = new MainAreaWidget({ content: widget });
      panel.id = OPEN;
      panel.title.label = 'Jupyter SVR';
      panel.title.icon = icon;
      app.shell.add(panel, 'main');
      app.shell.activateById(panel.id);
      void perform(() => load(folder));
    }
  });
  return OPEN;
}
