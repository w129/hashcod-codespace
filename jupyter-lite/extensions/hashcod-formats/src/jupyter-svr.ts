import type { JupyterFrontEnd } from '@jupyterlab/application';
import { PageConfig } from '@jupyterlab/coreutils';
import { jupyterWorkspace } from './account-drive';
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
  svgstr: '<svg viewBox="0 0 512 512" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="m512 256c0-140.61-115.39-256-256-256-41.792 0-82.619 11.704-119.262 31.143-29.39-26.871-75.048-26.322-103.482 2.113-28.42 28.433-28.967 74.094-2.111 103.482-19.439 36.641-31.145 77.47-31.145 119.262 0 140.61 115.39 256 256 256 41.792 0 82.619-11.708 119.262-31.145 30.62 28.001 75.917 25.452 103.482-2.111 28.42-28.433 28.967-74.09 2.111-103.48 19.439-36.643 31.145-77.472 31.145-119.264zm-482 0c0-35.466 9.806-70.109 25.699-101.464 30.253 13.509 62.744 5.672 83.626-15.211 22.588-22.588 27.523-56.056 15.211-83.626 31.355-15.893 65.998-25.699 101.464-25.699 124.072 0 226 101.928 226 226 0 35.466-9.806 70.109-25.699 101.464-27.563-12.31-61.029-7.386-83.626 15.211-22.588 22.588-27.523 56.056-15.211 83.626-31.355 15.893-65.998 25.699-101.464 25.699-124.072 0-226-101.928-226-226z"/><circle cx="256" cy="256" r="45"/><path d="m256 121c-74.443 0-135 60.557-135 135s60.557 135 135 135 135-60.557 135-135-60.557-135-135-135zm0 210c-41.353 0-75-33.647-75-75s33.647-75 75-75 75 33.647 75 75-33.647 75-75 75z"/></svg>'
});

type Plugin = { path: string; sourcePath?: string; editable?: boolean; shared?: boolean; title: string; description: string; icon: string; markdown?: string; repoCard?: { variant?: string; language?: string; languageColor?: string; stars?: number; forks?: number; license?: string; topics?: string[]; updatedAt?: string; isArchived?: boolean; isFork?: boolean } };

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

async function sharedCatalog(workspace: string, body?: object): Promise<{ plugins?: Plugin[] }> {
  const url = PageConfig.getBaseUrl().replace(/\/$/, '') + '/api/plugin-catalog';
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Hashcod-Jupyter-Workspace': workspace, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'No se pudo acceder al catálogo compartido.');
  return result;
}

async function listPlugins(): Promise<Plugin[]> {
  const session = await jupyterWorkspace();
  if (session.mode === 'desktop') return catalog<Plugin[]>('readonly', store => store.getAll());
  const result = await sharedCatalog(session.workspace);
  if (!Array.isArray(result.plugins)) throw new Error('El catálogo compartido no respondió.');
  return result.plugins;
}

async function savePlugin(entry: Plugin, previous: string): Promise<void> {
  const session = await jupyterWorkspace();
  if (session.mode === 'account') {
    await sharedCatalog(session.workspace, { action: 'put', id: previous, entry: { ...entry, sourcePath: entry.path } });
    return;
  }
  await catalog('readwrite', store => {
    if (previous && previous !== entry.path) {
      store.delete(previous);
      return store.add(entry);
    }
    return store.put(entry);
  });
}

async function removePlugin(path: string): Promise<void> {
  const session = await jupyterWorkspace();
  if (session.mode === 'desktop') await catalog('readwrite', store => store.delete(path));
  else await sharedCatalog(session.workspace, { action: 'remove', id: path });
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
  app.commands.addCommand(LIST, { execute: listPlugins });
  app.commands.addCommand(RELINK, {
    execute: async args => {
      const authorized = await app.commands.execute(OPEN);
      if (authorized && typeof args.path === 'string') selectReplacement(args.path);
    }
  });
  app.commands.addCommand(OPEN, {
    label: 'Crystalsin',
    caption: 'Edita el catálogo de HSC - Plugins',
    icon,
    execute: async () => {
      if (panel && !panel.isDisposed) {
        app.shell.activateById(panel.id);
        return true;
      }
      const widget = new Widget();
      widget.addClass('ocg-panel');
      const heading = element('header');
      heading.className = 'ocg-head';
      icon.element({ container: heading, width: '32px', height: '32px' });
      heading.append(element('h2', 'Crystalsin'));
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
      const title = element('input');
      title.maxLength = 120;
      const descriptionInput = element('textarea');
      descriptionInput.maxLength = 1000;
      const variant = element('select');
      variant.append(new Option('Default','default'), new Option('Outline','outline'));
      const isArchived = element('input');
      const isFork = element('input');
      isArchived.type = isFork.type = 'checkbox';
      const fields = {
        language: element('input'),
        languageColor: element('input'),
        stars: element('input'),
        forks: element('input'),
        license: element('input'),
        topics: element('input'),
        updatedAt: element('input')
      };
      fields.stars.type = fields.forks.type = 'number';
      fields.stars.min = fields.forks.min = '0';
      fields.updatedAt.type = 'date';
      fields.languageColor.placeholder = '#3178c6';
      function label(text: string, control: HTMLElement) {
        const wrapper = element('label', text + ' ');
        wrapper.append(control);
        return wrapper;
      }
      const edit = element('button', 'Editar ficha');
      edit.type = 'button';
      const controls = [refresh, save, remove, files, published, upload, title, descriptionInput, variant, isArchived, isFork, edit, ...Object.values(fields)];
      let busy = false;
      let ownPlugins: Plugin[] = [];
      let replacing = '';
      const replacement = element('p');
      const cancelReplacement = element('button', 'Cancelar cambio de archivo');
      cancelReplacement.type = 'button';
      cancelReplacement.hidden = true;
      selectReplacement = path => {
        title.value = descriptionInput.value = upload.value = '';
        variant.value = 'default';
        isArchived.checked = isFork.checked = false;
        for (const field of Object.values(fields)) field.value = '';
        replacing = path;
        const entry = ownPlugins.find(plugin => plugin.path === path);
        replacement.textContent = entry ? 'Editando: ' + entry.title : '';
        cancelReplacement.hidden = !path;
        save.textContent = 'Guardar en Use';
        if (!path) return;
        files.value = entry?.sourcePath || path;
        void perform(async () => {
          if (!entry || replacing !== path) return;
          title.value = entry.title;
          descriptionInput.value = entry.description;
          const data = entry.repoCard;
          variant.value = data?.variant || 'default';
          isArchived.checked = !!data?.isArchived;
          isFork.checked = !!data?.isFork;
          for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
            const value = data?.[key];
            fields[key].value = Array.isArray(value) ? value.join(', ') : String(value ?? '');
          }
        });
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
        ownPlugins = (await listPlugins()).filter(plugin => plugin.editable !== false);
        published.replaceChildren(new Option('Selecciona un plugin publicado', ''));
        for (const plugin of ownPlugins) published.append(new Option(plugin.title, plugin.path));
      }

      refresh.onclick = () => void perform(async () => { await browser.model.refresh(); syncFiles(); });
      files.onchange = () => { save.disabled = !files.value; upload.value = ''; };
      edit.onclick = () => { if (published.value) selectReplacement(published.value); };
      published.onchange = () => { remove.disabled = !published.value; };
      save.onclick = () => void perform(async () => {
        const previousPath = replacing;
        const image = upload.files?.[0];
        const source = await contents.get(files.value, { content: true, format: 'text' });
        for (const field of [fields.stars, fields.forks]) {
          if (field.value && (!Number.isSafeInteger(Number(field.value)) || Number(field.value) < 0)) {
            throw new Error('Estrellas y forks deben ser enteros no negativos.');
          }
        }
        if (fields.languageColor.value && !/^#[0-9a-f]{6}$/i.test(fields.languageColor.value.trim())) {
          throw new Error('Usa un color hexadecimal como #3178c6.');
        }
        if (source.type !== 'file' || !/\.(md|markdown)$/i.test(source.name) || typeof source.content !== 'string') {
          throw new Error('Selecciona un archivo Markdown de Jupyter MFA.');
        }
        const existing = ownPlugins.find(plugin => previousPath ? plugin.path === previousPath : (plugin.sourcePath || plugin.path) === source.path);
        if (previousPath && !existing) throw new Error('La ficha original ya no está en el catálogo.');
        const iconData = image ? await readIcon(image) : existing?.icon || "";
        const heading = source.content.match(/^#\s+([^\r\n]+)$/m)?.[1]?.trim();
        const description = source.content.split(/\r?\n/).find(line => line.trim() && !/^[#`~>]/.test(line.trim()));
        const entry = {
            path: source.path, title: (title.value.trim() || heading || source.name).slice(0, 120),
            description: (descriptionInput.value.trim() || (previousPath ? '' : (description || '').trim())).slice(0, 1000),
            icon: iconData, markdown: source.content,
            repoCard: {
              variant: variant.value, isArchived: isArchived.checked, isFork: isFork.checked,
              language: fields.language.value.trim(), languageColor: fields.languageColor.value.trim(),
              license: fields.license.value.trim(), updatedAt: fields.updatedAt.value,
              stars: fields.stars.value === '' ? undefined : Number(fields.stars.value),
              forks: fields.forks.value === '' ? undefined : Number(fields.forks.value),
              topics: [...new Set(fields.topics.value.split(',').map(value => value.trim()).filter(Boolean))]
            }
          };
        await savePlugin(entry, previousPath || existing?.path || '');
        if (replacing === previousPath) selectReplacement('');
        upload.value = '';
        window.dispatchEvent(new Event(CHANGED));
        await loadPublished();
        status.textContent = 'Plugin disponible en Use.';
      });
      remove.onclick = () => void perform(async () => {
        await removePlugin(published.value);
        window.dispatchEvent(new Event(CHANGED));
        await loadPublished();
        status.textContent = 'Ficha retirada. El Markdown sigue en Jupyter.';
      });
      const actions = element('div');
      actions.className = 'ocg-row';
      actions.append(refresh, save);
      const iconLabel = element('label', 'Icono del plugin (PNG o WebP, opcional) ');
      iconLabel.append(upload);
      widget.node.append(heading, element('p', 'Elige un Markdown de la carpeta abierta. En la versión web, Guardar en Use comparte esa copia con todas las cuentas de Jupyter MFA.'),
        location, replacement, cancelReplacement, files, iconLabel,
        label('Título', title), label('Descripción', descriptionInput), label('Variante', variant),
        label('Lenguaje', fields.language), label('Color del lenguaje', fields.languageColor), label('Estrellas', fields.stars), label('Forks', fields.forks), label('Licencia', fields.license), label('Temas (separados por comas)', fields.topics), label('Fecha de actualización', fields.updatedAt),
        label('Archived', isArchived), label('Fork', isFork), actions,
        element('h3', 'Tus plugins publicados'), published, edit, remove, status);
      panel = new MainAreaWidget({ content: widget });
      panel.id = OPEN;
      panel.title.label = 'Crystalsin';
      panel.title.icon = icon;
      app.shell.add(panel, 'main');
      app.shell.activateById(panel.id);
      browser.model.refreshed.connect(syncFiles);
      widget.disposed.connect(() => browser.model.refreshed.disconnect(syncFiles));
      syncFiles();
      void perform(loadPublished);
      return true;
    }
  });
  return OPEN;
}
