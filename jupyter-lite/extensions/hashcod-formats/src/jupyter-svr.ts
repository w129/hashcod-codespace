import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const OPEN = 'hashcod-formats:jupyter-svr';
const LIST = 'hsc-plugins:list';
const RELINK = 'hsc-plugins:relink';
const CHANGED = 'hsc-plugins:changed';
const icon = new LabIcon({
  name: OPEN,
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#258353" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6l2 2h10v11H3zM8 14l4-2 4 2v2l-4 2-4-2zM12 14v4"/></svg>'
});

type Plugin = { path: string; title: string; description: string; icon: string; markdown?: string };

async function catalog<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hashcod-hsc-plugins', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('plugins', { keyPath: 'path' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('plugins', mode);
      const result = run(tx.objectStore('plugins'));
      tx.oncomplete = () => resolve(result.result);
      tx.onabort = () => reject(tx.error || new Error('La operación del catálogo se interrumpió.'));
    });
  } finally {
    db.close();
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function readIcon(file: File): Promise<string> {
  if (!['image/png', 'image/webp'].includes(file.type) || file.size > 512 * 1024) {
    throw new Error('Elige un PNG o WebP de hasta 512 KB.');
  }
  const image = await createImageBitmap(file);
  const oversized = image.width > 2048 || image.height > 2048;
  image.close();
  if (oversized) throw new Error('El icono debe medir como máximo 2048 × 2048 píxeles.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function addJupyterSvr(app: JupyterFrontEnd, browser: IDefaultFileBrowser): string {
  let panel: MainAreaWidget<Widget> | undefined;
  let selectReplacement: (path: string) => void;
  app.commands.addCommand(LIST, { execute: () => catalog<Plugin[]>('readonly', store => store.getAll()) });
  app.commands.addCommand(RELINK, {
    execute: async args => {
      await app.commands.execute(OPEN);
      if (typeof args.path === 'string') selectReplacement(args.path);
    }
  });
  app.commands.addCommand(OPEN, {
    label: 'Jupyter SVR · Edition',
    caption: 'Edita el catálogo de HSC - Plugins',
    icon,
    execute: () => {
      if (panel && !panel.isDisposed) {
        app.shell.activateById(panel.id);
        return;
      }
      const widget = new Widget();
      widget.addClass('ocg-panel');
      const heading = element('header');
      heading.className = 'ocg-head';
      icon.element({ container: heading, width: '32px', height: '32px' });
      heading.append(element('h2', 'HSC - Plugins · Edition'));
      const contents = app.serviceManager.contents;
      const files = element('select');
      files.setAttribute('aria-label', 'Markdown de Jupyter MFA');
      const published = element('select');
      published.setAttribute('aria-label', 'Plugins publicados');
      const upload = element('input');
      upload.type = 'file';
      upload.accept = 'image/png,image/webp';
      upload.setAttribute('aria-label', 'Icono PNG o WebP');
      const status = element('p');
      status.setAttribute('role', 'status');
      const location = element('p');
      const refresh = element('button', 'Actualizar lista de Markdown');
      const save = element('button', 'Guardar en Use');
      const remove = element('button', 'Quitar del catálogo');
      const controls = [refresh, save, remove, files, published, upload];
      let busy = false;
      let replacing = '';
      const replacement = element('p');
      const cancelReplacement = element('button', 'Cancelar cambio de archivo');
      cancelReplacement.type = 'button';
      cancelReplacement.hidden = true;
      selectReplacement = path => {
        replacing = path;
        replacement.textContent = path ? 'Selecciona el Markdown que reemplazará a ' + path + '.' : '';
        cancelReplacement.hidden = !path;
        save.textContent = path ? 'Vincular archivo' : 'Guardar en Use';
      };
      cancelReplacement.onclick = () => selectReplacement('');
      for (const button of [refresh, save, remove]) {
        button.type = 'button';
        button.className = 'ocg-btn';
      }

      async function perform(operation: () => Promise<void>) {
        if (busy) return;
        busy = true;
        for (const control of controls) control.disabled = true;
        status.textContent = '';
        try {
          await operation();
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
          busy = false;
          for (const control of controls) control.disabled = false;
          save.disabled = !files.value;
          remove.disabled = !published.value;
        }
      }

      function syncFiles() {
        const path = browser.model.path || '';
        const selected = files.value;
        const markdown = Array.from(browser.model.items()).filter(item =>
          item.type === 'file' && /\.(md|markdown)$/i.test(item.name)
        );
        location.textContent = 'Carpeta del explorador: ' + (path || '/');
        files.replaceChildren(new Option(markdown.length ? 'Selecciona un Markdown' : 'No hay archivos Markdown en esta carpeta', ''));
        for (const item of markdown) files.append(new Option(item.name, item.path));
        files.value = markdown.some(item => item.path === selected) ? selected : '';
        if (files.value !== selected) upload.value = '';
        save.disabled = busy || !files.value;
      }

      async function loadPublished() {
        const plugins = await catalog<Plugin[]>('readonly', store => store.getAll());
        published.replaceChildren(new Option('Selecciona un plugin publicado', ''));
        for (const plugin of plugins) published.append(new Option(plugin.title, plugin.path));
      }

      refresh.onclick = () => void perform(async () => { await browser.model.refresh(); syncFiles(); });
      files.onchange = () => { save.disabled = !files.value; upload.value = ''; };
      published.onchange = () => { remove.disabled = !published.value; };
      save.onclick = () => void perform(async () => {
        const previousPath = replacing;
        const image = upload.files?.[0];
        const source = await contents.get(files.value, { content: true, format: 'text' });
        if (source.type !== 'file' || !/\.(md|markdown)$/i.test(source.name) || typeof source.content !== 'string') {
          throw new Error('Selecciona un archivo Markdown de Jupyter MFA.');
        }
        const existing = await catalog<Plugin | undefined>('readonly', store => store.get(previousPath || source.path));
        if (previousPath && !existing) throw new Error('La ficha original ya no está en el catálogo.');
        const iconData = image ? await readIcon(image) : existing?.icon || "";
        const heading = source.content.match(/^#\s+([^\r\n]+)$/m)?.[1]?.trim();
        const description = source.content.split(/\r?\n/).find(line => line.trim() && !/^[#`~>]/.test(line.trim()));
        await catalog('readwrite', store => {
          const entry = {
            path: source.path, title: (heading || source.name).slice(0, 120),
            description: (description || '').trim().slice(0, 190),
            icon: iconData, markdown: source.content
          };
          if (previousPath && previousPath !== source.path) {
            store.delete(previousPath);
            return store.add(entry);
          }
          return store.put(entry);
        });
        if (replacing === previousPath) selectReplacement('');
        upload.value = '';
        window.dispatchEvent(new Event(CHANGED));
        await loadPublished();
        status.textContent = 'Plugin disponible en Use.';
      });
      remove.onclick = () => void perform(async () => {
        await catalog('readwrite', store => store.delete(published.value));
        window.dispatchEvent(new Event(CHANGED));
        await loadPublished();
        status.textContent = 'Ficha retirada. El Markdown sigue en Jupyter.';
      });
      const actions = element('div');
      actions.className = 'ocg-row';
      actions.append(refresh, save);
      const iconLabel = element('label', 'Icono del plugin (PNG o WebP, opcional) ');
      iconLabel.append(upload);
      widget.node.append(heading, element('p', 'Elige un Markdown existente en la carpeta abierta en el explorador de Jupyter MFA.'),
        location, replacement, cancelReplacement, files, iconLabel, actions, element('h3', 'Plugins publicados'), published, remove, status);
      panel = new MainAreaWidget({ content: widget });
      panel.id = OPEN;
      panel.title.label = 'Jupyter SVR · Edition';
      panel.title.icon = icon;
      app.shell.add(panel, 'main');
      app.shell.activateById(panel.id);
      browser.model.refreshed.connect(syncFiles);
      widget.disposed.connect(() => browser.model.refreshed.disconnect(syncFiles));
      syncFiles();
      void perform(loadPublished);
    }
  });
  return OPEN;
}
