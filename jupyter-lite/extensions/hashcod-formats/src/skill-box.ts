/**
 * Skill Box Editor — Jupyter MFA / Other.
 * Native Lumino adaptation of the supplied Kokonut UI AI Prompt Input (MIT).
 * The original component's three-part control row is retained: (+), Style, High.
 * No simulated AI model calls: "intensity" is skill metadata only.
 */
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget, Notification } from '@jupyterlab/apputils';
import type { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';
import { createPromptLibrary, PromptLibraryStore, type PromptLibraryView } from './prompt-library';

const markSvg = '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 16 16"><path fill="currentColor" d="m4 1.5h-1v-1.5h1c1.67947 0 3.15537.871621 4 2.18718.84463-1.315559 2.3205-2.18718 4-2.18718h1v1.5h-1c-1.7949 0-3.25 1.45507-3.25 3.25v2.5h2.25v1.5h-2.25v2.5c0 1.7949 1.4551 3.25 3.25 3.25h1v1.5h-1c-1.6795 0-3.15536-.8716-4-2.1872-.84463 1.3156-2.32053 2.1872-4 2.1872h-1v-1.5h1c1.79493 0 3.25-1.4551 3.25-3.25v-2.5h-2.25v-1.5h2.25v-2.5c0-1.79493-1.45507-3.25-3.25-3.25z"/></svg>';
export const skillBoxIcon = new LabIcon({ name: 'hashcod-formats:skill-box', svgstr: markSvg });
const addIcon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const arrowIcon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 12 6-6 6 6M12 6v13"/></svg>';
const signalIcon = '<svg aria-hidden="true" viewBox="0 0 17 15" fill="#fb923c"><rect x="1" y="10" width="3" height="4" rx="1"/><rect x="6" y="7" width="3" height="7" rx="1"/><rect x="11" y="3" width="3" height="11" rx="1"/></svg>';
const MAX_FILE = 1024 * 1024;
const MAX_TEXT = 200_000;
const TEXT_FILE = /\.(md|markdown|txt|json|yaml|yml|csv|js|jsx|ts|tsx|py|html|css|xml|ini|toml|sh|sql|c|cpp|rs|java|php)$/i;
type Strength = 'Low' | 'Medium' | 'High';
type Card = {
  root: HTMLElement;
  textarea: HTMLTextAreaElement;
  title: HTMLInputElement;
  style: string;
  strength: Strength;
  styleValue: HTMLElement;
  strengthValue: HTMLElement;
  menuStyle: HTMLDetailsElement;
  menuPlus: HTMLDetailsElement;
  menuStrength: HTMLDetailsElement;
  groups: HTMLElement;
  status: HTMLElement;
  chips: HTMLElement;
  commandHelp: HTMLElement;
  filePicker: HTMLInputElement;
  library?: PromptLibraryView;
  saving: boolean;
};

function elt<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
function cleanLabel(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
}
function slug(raw: string): string {
  return raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'general';
}
function join(base: string, child: string): string {
  return base ? base + '/' + child : child;
}
function isNotFound(error: unknown): boolean {
  const value = error as { response?: { status?: number }; message?: string };
  return value?.response?.status === 404 || /\b404\b|not found|no existe|could not find (?:content|file) with path/i.test(value?.message || '');
}
function escapeMarkdown(raw: string): string {
  return cleanLabel(raw).replace(/([\\*_#\[\]<>|])/g, '\\$1');
}
export function skillMarkdown(title: string, style: string, strength: Strength, body: string): string {
  return '# ' + escapeMarkdown(title || 'Nueva skill') + '\n\n'
    + '> Estilo: ' + escapeMarkdown(style) + '  \n'
    + '> Intensidad: ' + strength + '  \n'
    + '> Creada con Skill Box Editor · Jupyter MFA\n\n'
    + '## Instrucciones\n\n' + body.trim() + '\n';
}

class SkillBoxPanel extends Widget {
  private readonly app: JupyterFrontEnd;
  private readonly browser: IDefaultFileBrowser;
  private readonly base: string;
  private readonly cards = new Set<Card>();
  private readonly promptLibrary: PromptLibraryStore;
  private readonly styles = new Map<string, string>([['general', 'General']]);
  private readonly stack = elt('section', { class: 'sb-stack', 'aria-label': 'Cajas de skills' });
  private readonly location = elt('span', { class: 'sb-location' });
  private readonly feedback = elt('div', { class: 'sb-global-status', role: 'status', 'aria-live': 'polite' });

  constructor(app: JupyterFrontEnd, browser: IDefaultFileBrowser) {
    super();
    this.app = app;
    this.browser = browser;
    this.base = browser.model.path || '';
    this.promptLibrary = new PromptLibraryStore(app.serviceManager.contents, this.base,
      () => this.mkdir(join(this.base, 'Skills')));
    this.id = 'hashcod-skill-box-panel';
    this.title.label = 'Skill Box Editor';
    this.title.icon = skillBoxIcon;
    this.title.closable = true;
    this.addClass('sb-panel');

    const emblem = elt('span', { class: 'sb-emblem' });
    skillBoxIcon.element({ container: emblem, height: '22px', width: '22px' });
    this.location.textContent = (this.base ? this.base + '/' : '') + 'Skills/';
    const top = elt('header', { class: 'sb-top' },
      elt('div', { class: 'sb-brand' }, emblem,
        elt('div', {}, elt('h1', {}, 'Skill Box Editor'), elt('p', {}, 'Crea, agrupa y guarda skills en Markdown'))),
      elt('div', { class: 'sb-top-meta' }, elt('span', { class: 'sb-kicker' }, 'Jupyter MFA · Other'),
        elt('span', { class: 'sb-ext' }, '.md'))
    );
    const heading = elt('div', { class: 'sb-heading' },
      elt('div', {}, elt('h2', {}, 'Tus cajas'), elt('p', {}, 'Usa /style para elegir un grupo y /keep para guardar.')),
      this.button('Nueva caja', () => this.addCard(), 'sb-new')
    );
    const foot = elt('footer', { class: 'sb-foot' },
      elt('span', {}, 'Carpeta de salida: ', this.location),
      elt('span', {}, 'Los archivos se guardan en el explorador izquierdo de Jupyter.')
    );
    // The source AI Prompt component is a compact composer; do not add a
    // dashboard header, invented tool panels or a separate footer around it.
    this.node.append(this.stack, this.feedback);
    this.addCard();
    void this.loadStyles();
  }

  private button(label: string, fn: () => void, cls = ''): HTMLButtonElement {
    const btn = elt('button', { type: 'button', class: cls }, label);
    btn.addEventListener('click', fn);
    return btn;
  }

  private announce(message: string, error = false): void {
    this.feedback.textContent = message;
    this.feedback.dataset.error = String(error);
    if (error) Notification.error(message, { autoClose: 7000 });
  }

  private async loadStyles(): Promise<void> {
    try {
      const path = join(this.base, 'Skills');
      const folder = await this.app.serviceManager.contents.get(path, { content: true });
      if (folder.type !== 'directory' || !Array.isArray(folder.content)) return;
      for (const f of folder.content as Array<{ type: string; name: string }>) {
        if (f.type === 'directory' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(f.name)) {
          this.styles.set(f.name, f.name === 'general' ? 'General' : f.name.replace(/-/g, ' '));
        }
      }
      for (const card of this.cards) this.populateGroups(card);
    } catch (error) {
      // On an empty workspace the Skills directory intentionally does not exist.
      if (!isNotFound(error)) this.announce('No se pudieron consultar los grupos de Skills.', true);
    }
  }

  private async mkdir(path: string): Promise<void> {
    const contents = this.app.serviceManager.contents;
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    try {
      const existing = await contents.get(path, { content: false });
      if (existing.type !== 'directory') throw new Error('La ruta existe y no es una carpeta: ' + path);
      return;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const fresh = await contents.newUntitled({ path: parent, type: 'directory' });
    try { await contents.rename(fresh.path, path); }
    catch (error) {
      // A concurrent tab may have created the directory before the rename.
      const existing = await contents.get(path, { content: false }).catch(() => null);
      if (existing?.type !== 'directory') throw error;
      await contents.delete(fresh.path).catch(() => undefined);
    }
  }

  private getStyleKey(label: string): string {
    const name = cleanLabel(label);
    return slug(name);
  }

  private addStyle(card: Card, raw: string): void {
    const label = cleanLabel(raw);
    if (!label || label.length > 60) {
      this.setCardStatus(card, 'El estilo debe tener entre 1 y 60 caracteres.', true);
      return;
    }
    const key = this.getStyleKey(label);
    this.styles.set(key, label);
    this.changeStyle(card, key);
    for (const entry of this.cards) this.populateGroups(entry);
    card.menuStyle.open = false;
    this.setCardStatus(card, 'Estilo seleccionado: ' + label);
  }

  private changeStyle(card: Card, key: string): void {
    card.style = key;
    card.styleValue.textContent = this.styles.get(key) || key;
    card.menuStyle.open = false;
  }

  private populateGroups(card: Card): void {
    card.groups.replaceChildren(...Array.from(this.styles.entries()).map(([key, name]) =>
      this.button((card.style === key ? '✓  ' : '    ') + name, () => this.changeStyle(card, key), 'sb-option')
    ));
  }

  private details(label: string, className: string): { details: HTMLDetailsElement; popup: HTMLElement; summary: HTMLElement } {
    const details = elt('details', { class: 'sb-menu ' + className });
    const summary = elt('summary', { 'aria-label': label, title: label });
    const popup = elt('div', { class: 'sb-popup' });
    details.append(summary, popup);
    return { details, popup, summary };
  }

  private addCard(): void {
    const n = this.cards.size + 1;
    const title = elt('input', { type: 'text', maxlength: '70', value: 'Nueva skill ' + n, 'aria-label': 'Nombre de la skill', class: 'sb-title' });
    const textarea = elt('textarea', { class: 'sb-textarea', spellcheck: 'true',
      placeholder: 'Escribe aquí las instrucciones de tu skill. Usa /style nombre y /keep para guardar.',
      'aria-label': 'Contenido de la skill', rows: '5' });
    const status = elt('div', { class: 'sb-status', role: 'status', 'aria-live': 'polite' });
    const chips = elt('div', { class: 'sb-chips', 'aria-label': 'Archivos incorporados' });
    const commandHelp = elt('div', { class: 'sb-commands', hidden: '' });
    const picker = elt('input', { type: 'file', multiple: '', class: 'sb-hidden',
      accept: '.md,.markdown,.txt,.json,.yaml,.yml,.csv,.js,.jsx,.ts,.tsx,.py,.html,.css,.xml,.ini,.toml,.sh,.sql,.c,.cpp,.rs,.java,.php,text/plain',
      'aria-label': 'Importar archivos de texto' });
    const plus = this.details('Más opciones', 'sb-plus');
    plus.summary.innerHTML = addIcon;
    const style = this.details('Seleccionar grupo de estilos', 'sb-style');
    const styleValue = elt('span', {}, 'Style');
    style.summary.append(elt('span', { class: 'sb-style-icon', 'aria-hidden': 'true' }, '✳'), styleValue, elt('span', { class: 'sb-chevron', 'aria-hidden': 'true' }, '⌄'));
    const groups = elt('div', { class: 'sb-group-list' });
    const createStyle = elt('input', { type: 'text', placeholder: 'Nuevo estilo', maxlength: '60', 'aria-label': 'Crear grupo de estilo' });
    const makeStyle = this.button('Añadir estilo', () => { this.addStyle(card, createStyle.value); createStyle.value = ''; }, 'sb-option sb-create');
    createStyle.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); makeStyle.click(); } });
    style.popup.append(elt('div', { class: 'sb-popup-title' }, 'GRUPOS DE ESTILOS'), groups,
      elt('div', { class: 'sb-create-row' }, createStyle, makeStyle));
    const strength = this.details('Intensidad de la skill', 'sb-strength');
    const strengthValue = elt('span', {}, 'High');
    strength.summary.innerHTML = signalIcon;
    strength.summary.append(strengthValue, elt('span', { class: 'sb-chevron', 'aria-hidden': 'true' }, '⌄'));
    const card: Card = { root: elt('article', { class: 'sb-card' }), textarea, title, style: 'general',
      strength: 'High', styleValue, strengthValue, menuStyle: style.details, menuPlus: plus.details,
      menuStrength: strength.details, groups, status, chips, commandHelp, filePicker: picker, saving: false };

    const bars = strength.summary.querySelectorAll<SVGRectElement>('rect');
    for (const amount of ['High', 'Medium', 'Low'] as Strength[]) {
      strength.popup.append(this.button((amount === 'High' ? '✓  ' : '    ') + amount, () => {
        card.strength = amount;
        card.strengthValue.textContent = amount;
        const lit = amount === 'High' ? 3 : amount === 'Medium' ? 2 : 1;
        bars.forEach((bar, i) => { bar.setAttribute('fill', i < lit ? '#fb923c' : '#ffffff33'); });
        strength.details.open = false;
        strength.popup.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
          const key = b.textContent?.replace(/^✓\s*/, '').trim() as Strength;
          b.textContent = (key === amount ? '✓  ' : '    ') + key;
        });
      }, 'sb-option'));
    }
    strength.popup.prepend(elt('div', { class: 'sb-popup-title' }, 'INTENSIDAD DE LA SKILL'));

    plus.popup.append(elt('div', { class: 'sb-popup-title' }, 'INSERTAR EN LA CAJA'),
      this.button('↑  Subir archivo de texto', () => { plus.details.open = false; picker.click(); }, 'sb-option'),
      this.button('▤  Importar desde Jupyter', () => { plus.details.open = false; void this.importFromJupyter(card); }, 'sb-option'),
      this.button('☰  Añadir plantilla de skill', () => { plus.details.open = false;
        this.insertText(card, '\n## Objetivo\n\n## Instrucciones\n\n## Restricciones\n\n## Ejemplos\n');
      }, 'sb-option'),
      this.button('+  Nueva caja', () => { plus.details.open = false; this.addCard(); }, 'sb-option'));

    picker.addEventListener('change', () => { void this.upload(card, Array.from(picker.files || [])); picker.value = ''; });
    const close = this.button('×', () => {
      if (textarea.value.trim() && !window.confirm('¿Descartar esta caja sin guardar?')) return;
      if (this.cards.size <= 1) { title.value = 'Nueva skill'; textarea.value = ''; chips.replaceChildren(); this.resize(textarea); return; }
      card.library?.dispose();
      this.cards.delete(card);
      card.root.remove();
    }, 'sb-close');
    close.setAttribute('aria-label', 'Eliminar esta caja');
    // A grouped, searchable prompt library appears ABOVE the box on every
    // meaningful text change; its selected template is inserted into this card.
    const library = createPromptLibrary(this.promptLibrary, selected => {
      this.insertText(card, '\n\n' + selected.prompt + '\n', selected.title);
      card.library?.close();
    }, message => this.setCardStatus(card, message, true));
    card.library = library;
    const bar = elt('header', { class: 'sb-card-head' }, title, library.trigger, close);
    // Cult UI popover is anchored to the input's top edge, not a full-width
    // static card, matching PopoverContent side=top sideOffset=8.
    const prompt = elt('div', { class: 'sb-prompt' }, library.root, chips, commandHelp, textarea, status);
    const save = this.button('', () => { void this.keep(card); }, 'sb-send');
    save.innerHTML = arrowIcon;
    save.setAttribute('aria-label', 'Guardar skill en Markdown');
    save.title = 'Guardar la skill en Jupyter (equivale a /keep)';
    const actions = elt('footer', { class: 'sb-actions' }, plus.details, style.details, strength.details,
      elt('span', { class: 'sb-action-spacer' }), save);
    card.root.append(bar, prompt, actions, picker);
    this.stack.append(card.root);
    this.cards.add(card);
    this.populateGroups(card);

    textarea.addEventListener('input', () => {
      this.resize(textarea);
      const last = (textarea.value.split(/\r?\n/).slice(-1)[0] || '').trim();
      if (/^\/(?:style|keep)?$/i.test(last) && last.startsWith('/')) {
        commandHelp.hidden = false;
        commandHelp.replaceChildren(
          this.button('/style — grupo de estilos', () => this.selectCommand(card, 'style'), 'sb-command'),
          this.button('/keep — guardar Markdown', () => this.selectCommand(card, 'keep'), 'sb-command')
        );
      } else commandHelp.hidden = true;
      library.updateDraft(textarea.value, !commandHelp.hidden || /^\s*\/(?:keep|style)\b/i.test(last));
    });
    textarea.addEventListener('keydown', event => {
      if (event.isComposing || event.key !== 'Enter' || event.shiftKey) return;
      const m = textarea.value.match(/(?:^|\n)\s*\/(style|keep)(?:[ \t]+([^\n]*))?[ \t]*$/i);
      if (!m) return;
      event.preventDefault();
      textarea.value = textarea.value.slice(0, textarea.value.length - m[0].length).trimEnd();
      this.resize(textarea);
      commandHelp.hidden = true;
      library.close();
      if (m[1].toLowerCase() === 'style') {
        if (m[2]?.trim()) this.addStyle(card, m[2]); else { style.details.open = true; createStyle.focus(); }
      } else {
        if (m[2]?.trim()) title.value = cleanLabel(m[2]);
        void this.keep(card);
      }
    });
    textarea.addEventListener('keydown', event => {
      if (event.key === 'Escape') library.close();
    });
    card.root.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
    card.root.addEventListener('drop', event => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void this.upload(card, Array.from(event.dataTransfer.files));
    });
    textarea.focus();
  }

  private selectCommand(card: Card, command: 'style' | 'keep'): void {
    const text = card.textarea.value.replace(/(?:^|\n)\/(?:style|keep)?$/, '');
    card.textarea.value = text + (text && !text.endsWith('\n') ? '\n' : '') + '/' + command;
    card.commandHelp.hidden = true;
    card.textarea.focus();
    this.resize(card.textarea);
    card.library?.updateDraft(card.textarea.value, true);
  }

  private resize(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(280, Math.max(56, textarea.scrollHeight)) + 'px';
  }

  private setCardStatus(card: Card, message: string, error = false): void {
    card.status.textContent = message;
    card.status.dataset.error = String(error);
  }

  private insertText(card: Card, text: string, label?: string): void {
    if (card.textarea.value.length + text.length > MAX_TEXT) {
      this.setCardStatus(card, 'El contenido supera el límite de 200.000 caracteres.', true);
      return;
    }
    const node = card.textarea;
    const from = node.selectionStart;
    node.setRangeText(text, from, node.selectionEnd, 'end');
    this.resize(node);
    if (label) card.chips.append(elt('span', { class: 'sb-chip' }, label));
    this.setCardStatus(card, label ? 'Texto integrado: ' + label : 'Plantilla añadida.');
    node.focus();
  }

  private async upload(card: Card, files: File[]): Promise<void> {
    for (const file of files.slice(0, 12)) {
      if (!TEXT_FILE.test(file.name) || file.size > MAX_FILE) {
        this.setCardStatus(card, 'Solo archivos de texto de hasta 1 MB (.md, .txt, .json, código...).', true);
        continue;
      }
      try {
        const text = await file.text();
        if (text.includes('\u0000')) throw new Error('El archivo parece binario');
        this.insertText(card, '\n\n## Archivo importado: ' + cleanLabel(file.name) + '\n\n' + text + '\n', file.name);
      } catch {
        this.setCardStatus(card, 'No se pudo leer el archivo ' + cleanLabel(file.name), true);
      }
    }
  }

  private async importFromJupyter(card: Card): Promise<void> {
    try {
      const folder = await this.app.serviceManager.contents.get(this.browser.model.path || '', { content: true });
      const files = (Array.isArray(folder.content) ? folder.content : []) as Array<{ name: string; path: string; type: string }>;
      const candidates = files.filter(f => f.type === 'file' && TEXT_FILE.test(f.name)).slice(0, 80);
      if (!candidates.length) { this.setCardStatus(card, 'No hay archivos de texto en la carpeta abierta del explorador.', true); return; }
      const select = elt('select', { class: 'sb-import-select', 'aria-label': 'Archivo a integrar' });
      select.append(...candidates.map(f => elt('option', { value: f.path }, f.name)));
      const confirm = this.button('Importar', () => { void (async () => {
        const chosen = candidates.find(f => f.path === select.value);
        if (!chosen) return;
        const model = await this.app.serviceManager.contents.get(chosen.path, { content: true });
        const imported = model.format === 'json' ? JSON.stringify(model.content, null, 2)
          : model.format === 'text' && typeof model.content === 'string' ? model.content : null;
        if (model.type !== 'file' || typeof imported !== 'string' || imported.length > MAX_FILE)
          throw new Error('El archivo no es texto de hasta 1 MB.');
        this.insertText(card, '\n\n## Archivo Jupyter: ' + cleanLabel(chosen.name) + '\n\n' + imported + '\n', chosen.name);
        chooser.remove();
      })().catch(e => this.setCardStatus(card, (e as Error).message, true)); }, 'sb-option');
      const chooser = elt('div', { class: 'sb-import-panel' },
        elt('span', {}, 'Archivo del explorador izquierdo'), select, confirm,
        this.button('Cancelar', () => chooser.remove(), 'sb-option'));
      card.commandHelp.hidden = true;
      card.root.querySelector('.sb-prompt')?.prepend(chooser);
    } catch (error) {
      this.setCardStatus(card, 'No se pudo consultar el explorador: ' + (error as Error).message, true);
    }
  }

  private async keep(card: Card): Promise<void> {
    if (card.saving) return;
    const body = card.textarea.value.trim();
    if (!body) { this.setCardStatus(card, 'Escribe el contenido de la skill antes de /keep.', true); return; }
    const title = cleanLabel(card.title.value) || 'Nueva skill';
    card.saving = true;
    card.root.classList.add('sb-saving');
    this.setCardStatus(card, 'Guardando Markdown en Jupyter…');
    try {
      const manager = this.app.serviceManager.contents;
      const root = join(this.base, 'Skills');
      const dir = join(root, card.style);
      await this.mkdir(root);
      await this.mkdir(dir);
      // The account-backed JupyterLite drive silently overwrites on rename.
      // Reserve first, then use a 122-bit random destination instead of a
      // collision-prone <title>.md shared by concurrent cards/tabs.
      const created = await manager.newUntitled({ path: dir, type: 'file', ext: '.md' });
      await manager.save(created.path, { type: 'file', format: 'text',
        content: skillMarkdown(title, this.styles.get(card.style) || card.style, card.strength, body) });
      let path = created.path;
      const uniqueName = slug(title) + '-' + crypto.randomUUID() + '.md';
      const destination = join(dir, uniqueName);
      let exists = false;
      try { await manager.get(destination, { content: false }); exists = true; }
      catch (error) { if (!isNotFound(error)) throw error; }
      if (!exists) {
        try { path = (await manager.rename(created.path, destination)).path; }
        catch { /* The reserved Markdown remains safely stored under its unique temporary name. */ }
      }
      // Move the left file browser to the saved folder, so the Markdown is visible.
      try { await this.browser.model.cd(dir); } catch { /* File remains saved. */ }
      try { await this.app.commands.execute('docmanager:open', { path, factory: 'Editor' }); }
      catch { /* The file is still available in the browser. */ }
      this.setCardStatus(card, 'Guardada en ' + path);
      this.announce('Skill guardada: ' + path);
      Notification.success('Markdown guardado: ' + path, { autoClose: 6000 });
    } catch (error) {
      this.setCardStatus(card, 'Error al guardar: ' + (error as Error).message, true);
      this.announce('No se pudo guardar la skill en Jupyter.', true);
    } finally {
      card.saving = false;
      card.root.classList.remove('sb-saving');
    }
  }

  dispose(): void {
    if (this.isDisposed) return;
    for (const card of this.cards) card.library?.dispose();
    this.cards.clear();
    super.dispose();
  }
}

export function addSkillBox(app: JupyterFrontEnd, browser: IDefaultFileBrowser): string {
  const command = 'hashcod-formats:skill-box';
  let area: MainAreaWidget<SkillBoxPanel> | null = null;
  app.commands.addCommand(command, {
    label: 'Skill Box Editor',
    caption: 'Editor por cajas: /style organiza grupos; /keep crea Markdown real en el explorador de Jupyter.',
    icon: skillBoxIcon,
    execute: () => {
      if (!area || area.isDisposed) {
        const panel = new SkillBoxPanel(app, browser);
        area = new MainAreaWidget({ content: panel });
        area.id = 'hashcod-skill-box-area';
        area.title.label = 'Skill Box Editor';
        area.title.icon = skillBoxIcon;
        area.title.closable = true;
      }
      if (!area.isAttached) app.shell.add(area, 'main');
      app.shell.activateById(area.id);
      return area;
    }
  });
  return command;
}
