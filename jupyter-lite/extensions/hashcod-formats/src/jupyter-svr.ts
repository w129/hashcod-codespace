import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const OPEN = 'hashcod-formats:jupyter-svr';
const LIST = 'hsc-plugins:list';
const CHANGED = 'hsc-plugins:changed';
const icon = new LabIcon({
  name: OPEN,
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#258353" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6l2 2h10v11H3zM8 14l4-2 4 2v2l-4 2-4-2zM12 14v4"/></svg>'
});

type Plugin = { path: string; title: string; description: string; icon: string };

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
  app.commands.addCommand(LIST, { execute: () => catalog<Plugin[]>('readonly', store => store.getAll()) });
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
      const refresh = element('button', 'Cargar carpeta del explorador');
      const save = element('button', 'Guardar en Use');
      const remove = element('button', 'Quitar del catálogo');
      const controls = [refresh, save, remove, files, published, upload];
      let busy = false;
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

      async function loadFiles() {
        const path = browser.model.path || '';
        const listing = await contents.get(path, { content: true });
        if (listing.type !== 'directory' || !Array.isArray(listing.content)) throw new Error('No se pudo listar esta carpeta.');
        upload.value = '';
        location.textContent = 'Carpeta del explorador: ' + (path || '/');
        files.replaceChildren(new Option('Selecciona un Markdown', ''));
        for (const item of listing.content) {
          if (item.type === 'file' && /\.(md|markdown)$/i.test(item.name)) {
            files.append(new Option(item.name, item.path));
          }
        }
      }

      async function loadPublished() {
        const plugins = await catalog<Plugin[]>('readonly', store => store.getAll());
        published.replaceChildren(new Option('Selecciona un plugin publicado', ''));
        for (const plugin of plugins) published.append(new Option(plugin.title, plugin.path));
      }

      refresh.onclick = () => void perform(loadFiles);
      files.onchange = () => { save.disabled = !files.value; upload.value = ''; };
      published.onchange = () => { remove.disabled = !published.value; };
      save.onclick = () => void perform(async () => {
        const source = await contents.get(files.value, { content: true, format: 'text' });
        if (source.type !== 'file' || !/\.(md|markdown)$/i.test(source.name) || typeof source.content !== 'string') {
          throw new Error('Selecciona un archivo Markdown de Jupyter MFA.');
        }
        const existing = await catalog<Plugin | undefined>('readonly', store => store.get(source.path));
        const image = upload.files?.[0];
        const iconData = image ? await readIcon(image) : existing?.icon || "";
        const heading = source.content.match(/^#\s+([^\r\n]+)$/m)?.[1]?.trim();
        const description = source.content.split(/\r?\n/).find(line => line.trim() && !/^[#`~>]/.test(line.trim()));
        await catalog('readwrite', store => store.put({
          path: source.path, title: (heading || source.name).slice(0, 120),
          description: (description || '').trim().slice(0, 190),
          icon: iconData
        }));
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
      widget.node.append(heading, element('p', 'Elige un Markdown guardado en Jupyter MFA. El icono transparente PNG o WebP se mostrará sobre blanco.'),
        location, files, upload, actions, element('h3', 'Plugins publicados'), published, remove, status);
      panel = new MainAreaWidget({ content: widget });
      panel.id = OPEN;
      panel.title.label = 'Jupyter SVR · Edition';
      panel.title.icon = icon;
      app.shell.add(panel, 'main');
      app.shell.activateById(panel.id);
      void perform(async () => { await loadFiles(); await loadPublished(); });
    }
  });
  return OPEN;
}
