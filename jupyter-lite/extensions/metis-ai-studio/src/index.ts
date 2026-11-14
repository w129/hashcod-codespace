import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ILauncher } from '@jupyterlab/launcher';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const OPEN = 'metis:open';
const EDITION = 'hashcod-formats:jupyter-svr';
const LIST = 'hsc-plugins:list';
const CHANGED = 'hsc-plugins:changed';
const NAME = 'HSC - Plugins';
const icon = new LabIcon({
  name: 'hsc-plugins:catalog',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#e87529" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19V8l7 5 7-5v11M5 8l7-4 7 4M12 13v6"/><circle cx="5" cy="19" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="19" cy="19" r="1"/></svg>'
});

type PluginCard = { path: string; title: string; description: string; icon: string; markdown?: string };

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

class CatalogPanel extends Widget {
  private cards = element('section');
  private status = element('p');
  private revision = 0;

  constructor(private readonly app: JupyterFrontEnd) {
    super();
    this.id = 'hashcod-metis-studio';
    this.title.label = NAME;
    this.title.icon = icon;
    this.addClass('hsc-plugins');
    const heading = element('header');
    icon.element({ container: heading, width: '26px', height: '26px' });
    heading.append(element('h2', NAME));
    const nav = element('nav');
    nav.setAttribute('aria-label', NAME);
    const use = element('button', 'Use');
    const edition = element('button', 'Edition');
    use.type = edition.type = 'button';
    use.setAttribute('aria-pressed', 'true');
    use.onclick = this.refresh;
    edition.onclick = () => void this.openEdition();
    const backup = element('button', 'Exportar respaldo');
    backup.type = 'button';
    backup.onclick = async () => {
      backup.disabled = true;
      try {
        const entries = await this.app.commands.execute(LIST) as PluginCard[];
        if (!entries.length) throw new Error('Agrega un plugin en Edition antes de exportar.');
        const plugins = [];
        for (const entry of entries) {
          plugins.push({ ...entry, markdown: await this.loadMarkdown(entry) });
        }
        const payload = JSON.stringify({ schemaVersion: 1, plugins }, null, 2);
        const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
        try {
          const link = element('a');
          link.href = url;
          link.download = 'hsc-plugins-backup.json';
          link.click();
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        this.status.textContent = 'Respaldo listo para la prueba local de S3.';
      } catch (error) {
        this.status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        backup.disabled = false;
      }
    };
    nav.append(use, edition, backup);
    this.cards.className = 'hsc-plugin-cards';
    this.cards.setAttribute('aria-label', 'Plugins disponibles');
    this.status.setAttribute('role', 'status');
    this.node.append(heading, nav, this.cards, this.status);
    window.addEventListener(CHANGED, this.refresh);
  }

  override dispose() {
    window.removeEventListener(CHANGED, this.refresh);
    super.dispose();
  }

  private async openEdition() {
    try {
      await this.app.commands.execute(EDITION);
    } catch {
      this.status.textContent = 'Jupyter SVR · Edition no está disponible.';
    }
  }

  refresh = async () => {
    const revision = ++this.revision;
    try {
      const entries = await this.app.commands.execute(LIST) as PluginCard[];
      if (this.isDisposed || revision !== this.revision) return;
      const sorted = [...entries].sort((a, b) => a.title.localeCompare(b.title));
      this.cards.replaceChildren(...sorted.map(entry => this.card(entry)));
      this.status.textContent = sorted.length ? '' : 'Todavía no hay plugins. Agrega un Markdown desde Edition.';
    } catch {
      if (!this.isDisposed && revision === this.revision) {
        this.cards.replaceChildren();
        this.status.textContent = 'No se pudo cargar el catálogo de Edition.';
      }
    }
  };

  private async loadMarkdown(entry: PluginCard) {
    try {
      const document = await this.app.serviceManager.contents.get(entry.path, { content: true, format: 'text' });
      if (document.type === 'file' && typeof document.content === 'string') return document.content;
    } catch {
      if (typeof entry.markdown === 'string') return entry.markdown;
    }
    throw new Error('No se pudo leer ' + entry.path + '. Vuelve a vincular el Markdown en Edition.');
  }

  private card(entry: PluginCard) {
    const card = element('details');
    card.className = 'hsc-plugin-card';
    const summary = element('summary');
    const mark = element('span');
    mark.className = 'hsc-plugin-icon';
    mark.setAttribute('aria-hidden', 'true');
    if (new RegExp('^data:image/(png|webp);base64,[a-z0-9+/=]+$', 'i').test(entry.icon)) {
      const image = element('img');
      image.src = entry.icon;
      image.alt = '';
      mark.append(image);
    } else {
      icon.element({ container: mark, width: '24px', height: '24px' });
    }
    const details = element('span');
    details.className = 'hsc-plugin-card-heading';
    details.append(element('span', 'Markdown'), element('strong', entry.title));
    const chevron = element('span');
    chevron.className = 'hsc-plugin-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    summary.append(mark, details, chevron);

    const body = element('div');
    body.className = 'hsc-plugin-card-body';
    if (entry.description) body.append(element('p', entry.description));
    const metadata = element('dl');
    metadata.append(element('dt', 'Archivo'), element('dd', entry.path));
    const button = element('button', 'Abrir Markdown');
    button.type = 'button';
    const relink = element('button', 'Volver a vincular');
    relink.type = 'button';
    relink.onclick = async () => {
      try {
        await this.app.commands.execute('hsc-plugins:relink', { path: entry.path });
      } catch {
        this.status.textContent = 'Jupyter SVR · Edition no está disponible.';
      }
    };
    body.append(metadata, button, relink);
    const snapshot = element('pre');
    snapshot.hidden = true;
    snapshot.style.whiteSpace = 'pre-wrap';
    body.append(snapshot);
    card.append(summary, body);
    button.onclick = async () => {
      try {
        const document = await this.app.serviceManager.contents.get(entry.path, { content: true, format: 'text' });
        if (document.type !== 'file' || typeof document.content !== 'string') throw new Error('El Markdown ya no está disponible.');
        snapshot.hidden = true;
        await this.app.commands.execute('docmanager:open', { path: entry.path, factory: 'Markdown Preview' });
        this.status.textContent = '';
      } catch {
        if (typeof entry.markdown === 'string') {
          snapshot.textContent = entry.markdown;
          snapshot.hidden = false;
          this.status.textContent = 'Se muestra la copia guardada. Vuelve a vincular el archivo para abrir su versión actual.';
        } else {
          this.status.textContent = 'El Markdown ya no está en esa ruta. Pulsa Religar Markdown y selecciónalo desde Edition.';
        }
      }
    };
    return card;
  }
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@hashcod/metis-ai-studio:plugin',
  autoStart: true,
  optional: [ILauncher],
  activate(app: JupyterFrontEnd, launcher: ILauncher | null) {
    let panel: CatalogPanel | undefined;
    app.commands.addCommand(OPEN, {
      label: NAME,
      caption: 'Consulta y administra tus plugins Markdown',
      icon,
      execute: () => {
        if (!panel || panel.isDisposed) {
          panel = new CatalogPanel(app);
          app.shell.add(panel, 'right', { rank: 950 });
        }
        app.shell.activateById(panel.id);
        void panel.refresh();
      }
    });
    launcher?.add({ command: OPEN, rank: 80 });
    const bar = new Widget();
    bar.addClass('metis-topbar');
    const button = element('button');
    button.type = 'button';
    button.title = NAME;
    button.setAttribute('aria-label', NAME);
    icon.element({ container: button, width: '19px', height: '19px' });
    button.onclick = () => void app.commands.execute(OPEN);
    bar.node.append(button);
    app.shell.add(bar, 'top', { rank: 113 });
  }
};
export default plugin;
