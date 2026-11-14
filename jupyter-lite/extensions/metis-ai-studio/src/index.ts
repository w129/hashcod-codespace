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

type PluginCard = { path: string; title: string; description: string; icon: string; markdown?: string; repoCard?: { variant?: string; language?: string; languageColor?: string; stars?: number; forks?: number; license?: string; topics?: string[]; updatedAt?: string; isArchived?: boolean; isFork?: boolean } };

// RepoCard layout reference: https://ui.justinlevine.me/docs/components/repo-card
const metricPaths = {"star":"M8 1l2.1 4.3 4.8.7-3.5 3.4.8 4.8L8 12l-4.2 2.2.8-4.8L1.1 6l4.8-.7z","fork":"M4 2v4a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V2M8 8v6","license":"M3 2h10v12H3zM5 5h6M5 8h6","clock":"M8 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM8 4v4l2 2"};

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

  private metric(label: string, value: string, glyph: keyof typeof metricPaths) {
    const item = element('span');
    item.title = label;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', metricPaths[glyph]);
    svg.append(path);
    item.append(svg, document.createTextNode(value));
    return item;
  }

  private card(entry: PluginCard) {
    const card = element('article');
    card.className = 'hsc-plugin-card';
    card.dataset.variant = entry.repoCard?.variant || 'default';
    const data = entry.repoCard;
    const button = element('button');
    button.type = 'button';
    button.className = 'hsc-repo-open';
    button.setAttribute('aria-label', 'Abrir Markdown: ' + entry.title);
    const heading = element('span');
    heading.className = 'hsc-repo-heading';
    const mark = element('span');
    mark.className = 'hsc-plugin-icon';
    if (new RegExp('^data:image/(png|webp);base64,[a-z0-9+/=]+$', 'i').test(entry.icon)) {
      const image = element('img');
      image.src = entry.icon;
      image.alt = '';
      mark.append(image);
    } else {
      icon.element({ container: mark, width: '16px', height: '16px' });
    }
    heading.append(mark, element('strong', entry.title));
    if (data?.isArchived) heading.append(element('small', 'Archived'));
    if (data?.isFork) heading.append(element('small', 'Fork'));
    button.append(heading);
    if (entry.description) {
      const description = element('span', entry.description);
      description.className = 'hsc-repo-description';
      button.append(description);
    }
    const topics = data?.topics || [];
    if (topics.length) {
      const tags = element('span');
      tags.className = 'hsc-repo-topics';
      for (const topic of topics.slice(0, 4)) tags.append(element('span', topic));
      if (topics.length > 4) tags.append(element('span', '+' + (topics.length - 4)));
      button.append(tags);
    }
    const meta = element('span');
    meta.className = 'hsc-repo-meta';
    if (data?.language) {
      const language = element('span');
      const dot = element('i');
      dot.style.backgroundColor = /^#[0-9a-f]{6}$/i.test(data.languageColor || '') ? data.languageColor! : '#8b8b8b';
      language.append(dot, document.createTextNode(data.language));
      meta.append(language);
    }
    const count = new Intl.NumberFormat(document.documentElement.lang || 'es', { notation: 'compact' });
    if (typeof data?.stars === 'number') meta.append(this.metric('Estrellas', count.format(data.stars), 'star'));
    if (typeof data?.forks === 'number' && data.forks > 0) meta.append(this.metric('Forks', count.format(data.forks), 'fork'));
    if (data?.license && data.license !== 'NOASSERTION') meta.append(this.metric('Licencia', data.license, 'license'));
    if (data?.updatedAt) {
      const days = Math.floor((Date.now() - new Date(data.updatedAt + 'T00:00:00').getTime()) / 86400000);
      if (Number.isFinite(days)) {
        const relative = new Intl.RelativeTimeFormat(document.documentElement.lang || 'es', { numeric: 'auto' });
        const date = Math.abs(days) < 30 ? relative.format(-days, 'day')
          : Math.abs(days) < 365 ? relative.format(-Math.trunc(days / 30), 'month')
          : relative.format(-Math.trunc(days / 365), 'year');
        meta.append(this.metric('Actualización', date, 'clock'));
      }
    }
    if (meta.childElementCount) button.append(meta);
    const relink = element('button', 'Volver a vincular');
    relink.type = 'button';
    relink.hidden = true;
    relink.onclick = async () => {
      try {
        await this.app.commands.execute('hsc-plugins:relink', { path: entry.path });
      } catch {
        this.status.textContent = 'Jupyter SVR · Edition no está disponible.';
      }
    };
    const snapshot = element('pre');
    snapshot.hidden = true;
    snapshot.style.whiteSpace = 'pre-wrap';
    card.append(button, relink, snapshot);
    button.onclick = async () => {
      try {
        const document = await this.app.serviceManager.contents.get(entry.path, { content: true, format: 'text' });
        if (document.type !== 'file' || typeof document.content !== 'string') throw new Error('El Markdown ya no está disponible.');
        snapshot.hidden = true;
        relink.hidden = true;
        await this.app.commands.execute('docmanager:open', { path: entry.path, factory: 'Markdown Preview' });
        this.status.textContent = '';
      } catch {
        relink.hidden = false;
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
