/**
 * Prompt Library for Skill Box Editor.
 *
 * JupyterLab-native equivalent of the supplied shadcn PromptLibrary composition
 * (Trigger, Content, Search, Group, Item, Empty, Footer and CreateDialog).
 * Grouped suggestions appear above the editor as the user writes and are ranked
 * locally. Custom prompts persist only via the active account's Contents API.
 */
import type { Contents } from '@jupyterlab/services';

export interface LibraryPrompt {
  id: string;
  title: string;
  description: string;
  prompt: string;
  category: string;
  isCustom?: boolean;
}

export const SAMPLE_PROMPTS: LibraryPrompt[] = [
  {
    id: 'code-review', title: 'Code Review', category: 'Development',
    description: 'Review code for best practices and potential issues',
    prompt: 'Please review the following code for:\n- Best practices and coding standards\n- Potential bugs or edge cases\n- Performance optimizations\n- Security vulnerabilities\n- Suggestions for improvement'
  },
  {
    id: 'explain-code', title: 'Explain Code', category: 'Development',
    description: 'Get a detailed explanation of how code works',
    prompt: 'Please explain this code in detail:\n- What does each part do?\n- How do the components interact?\n- What are the key concepts being used?\n- Are there any important patterns or techniques?'
  },
  {
    id: 'write-tests', title: 'Write Tests', category: 'Testing',
    description: 'Generate unit tests for the given code',
    prompt: 'Please write comprehensive unit tests for this code:\n- Cover all public methods and functions\n- Include edge cases and error scenarios\n- Use descriptive test names\n- Add comments explaining what each test validates'
  },
  {
    id: 'refactor', title: 'Refactor Code', category: 'Development',
    description: 'Suggest improvements and cleaner implementations',
    prompt: 'Please refactor this code to:\n- Improve readability and maintainability\n- Follow SOLID principles\n- Reduce complexity and duplication\n- Use modern language features where appropriate'
  },
  {
    id: 'document', title: 'Generate Documentation', category: 'Documentation',
    description: 'Create documentation for code or APIs',
    prompt: 'Please generate documentation for this code including:\n- Overview and purpose\n- Parameters and return values\n- Usage examples\n- Any important notes or caveats'
  }
];

const GROUPS = ['Development', 'Testing', 'Documentation', 'Custom'] as const;
const MAX_CUSTOM = 120;
const MAX_CONTENT = 20_000;
const STOPWORDS = new Set([
  'the','and','for','with','from','this','that','have','your','are','was','then',
  'una','uno','con','por','para','como','del','las','los','que','eso','esta',
  'este','esto','ser','hay','hacer','usar','quiero','sobre','crear','escribir'
]);
const SYNONYMS: Record<string, string[]> = {
  codigo: ['code'], code: ['codigo'], programacion: ['development','code'],
  desarrollar: ['development','code'], revisar: ['review','best','issues'],
  revision: ['review'], pruebas: ['test','testing'], prueba: ['test','testing'],
  test: ['tests','testing'], error: ['bugs','issues','edge'],
  documentacion: ['documentation'], documento: ['document','documentation'],
  explicar: ['explain'], explicacion: ['explain'],
  refactorizar: ['refactor'], seguridad: ['security'],
  rendimiento: ['performance'], funciones: ['functions'], 
  skill: ['prompt'], habilidad: ['prompt']
};

function norm(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function tokens(value: string): string[] {
  return [...new Set(norm(value).split(/[^a-z0-9]+/).filter(s => s.length > 2 && !STOPWORDS.has(s)).slice(-24))];
}
/** Local-only keyword relevance (not a remote model and never sends the draft). */
export function rankPrompts(prompts: LibraryPrompt[], query: string): LibraryPrompt[] {
  const words = tokens(query.slice(-600));
  if (!words.length) return [];
  const expanded = [...new Set(words.flatMap(w => [w, ...(SYNONYMS[w] || [])]))];
  return prompts.map((item, order) => {
    const title = norm(item.title), description = norm(item.description);
    const body = norm(item.prompt), category = norm(item.category);
    const score = expanded.reduce((sum, term) => sum +
      (title.includes(term) ? 7 : 0) + (description.includes(term) ? 4 : 0) +
      (category.includes(term) ? 3 : 0) + (body.includes(term) ? 1 : 0), 0);
    return { item, score, order };
  }).filter(v => v.score > 0).sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 15).map(v => v.item);
}
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...kids);
  return node;
}
function sanitize(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}
function validCustom(value: unknown): value is LibraryPrompt {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<LibraryPrompt>;
  return typeof v.id === 'string' && /^custom-[a-z0-9-]{8,80}$/i.test(v.id)
    && typeof v.category === 'string' && v.category.length <= 60 && v.isCustom === true
    && !!sanitize(v.title, 80) && typeof v.prompt === 'string'
    && !!sanitize(v.prompt, MAX_CONTENT) && v.prompt.length <= MAX_CONTENT
    && typeof v.description === 'string' && v.description.length <= 180;
}

export class PromptLibraryStore {
  private readonly manager: Contents.IManager;
  private readonly folder: string;
  private readonly ensureFolder: () => Promise<void>;
  private readonly listeners = new Set<() => void>();
  private custom: LibraryPrompt[] = [];
  private loaded = false;
  private queue: Promise<void> = Promise.resolve();
  private loading: Promise<void> | null = null;

  constructor(manager: Contents.IManager, base: string, ensureFolder: () => Promise<void>) {
    this.manager = manager;
    this.folder = base ? base + '/Skills' : 'Skills';
    this.ensureFolder = ensureFolder;
  }
  get all(): LibraryPrompt[] { return [...SAMPLE_PROMPTS, ...this.custom]; }
  get filePath(): string { return this.folder + '/prompt-library.json'; }
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }
  private announce(): void {
    for (const cb of this.listeners) cb();
  }
  async load(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const file = await this.manager.get(this.filePath, { content: true });
        if (file.type !== 'file') throw new Error('Formato de biblioteca inválido.');
        // JupyterLite may report .json as format=json with an already parsed
        // object, even if it was originally saved with format=text.
        let stored: unknown;
        if (file.format === 'json') {
          stored = file.content;
          if (JSON.stringify(stored ?? '').length > 2_500_000) throw new Error('Biblioteca demasiado grande.');
        } else if (file.format === 'text' && typeof file.content === 'string') {
          if (file.content.length > 2_500_000) throw new Error('Biblioteca demasiado grande.');
          stored = JSON.parse(file.content);
        } else {
          throw new Error('Formato de biblioteca inválido.');
        }
        if (!stored || typeof stored !== 'object' || !Array.isArray((stored as { prompts?: unknown }).prompts)) {
          throw new Error('Biblioteca dañada.');
        }
        this.custom = (stored as { prompts: unknown[] }).prompts.filter(validCustom).slice(0, MAX_CUSTOM);
      } catch (error) {
        // Missing library on a new account is normal; malformed stored libraries are not.
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status !== 404 && !/\b404\b|not found|no existe|could not find (?:content|file) with path/i.test((error as Error)?.message || '')) throw error;
      } finally {
        this.loaded = true;
        this.announce();
      }
    })();
    try { await this.loading; } finally { this.loading = null; }
  }
  async create(title: string, description: string, prompt: string, category = ''): Promise<void> {
    title = sanitize(title, 80);
    description = sanitize(description, 180);
    category = sanitize(category, 60);
    if (prompt.length > MAX_CONTENT) throw new Error('El prompt supera los 20.000 caracteres.');
    prompt = sanitize(prompt, MAX_CONTENT);
    if (!title || !description || !prompt) throw new Error('Title, description and prompt are required.');
    await this.enqueue(async () => {
      if (!this.loaded) await this.load();
      if (this.custom.length >= MAX_CUSTOM) throw new Error('Límite de 120 prompts personalizados.');
      const item: LibraryPrompt = {
        id: 'custom-' + crypto.randomUUID(), title, description, prompt, category: category || 'Custom', isCustom: true
      };
      const next = [...this.custom, item];
      await this.ensureFolder();
      await this.manager.save(this.filePath, { type: 'file', format: 'text',
        content: JSON.stringify({ version: 1, prompts: next }, null, 2) + '\n' });
      this.custom = next;
      this.announce();
    });
  }
  async remove(id: string): Promise<void> {
    if (!/^custom-[a-z0-9-]{8,80}$/i.test(id)) return;
    await this.enqueue(async () => {
      if (!this.loaded) await this.load();
      const next = this.custom.filter(p => p.id !== id);
      if (next.length === this.custom.length) return;
      await this.ensureFolder();
      await this.manager.save(this.filePath, { type: 'file', format: 'text',
        content: JSON.stringify({ version: 1, prompts: next }, null, 2) + '\n' });
      this.custom = next;
      this.announce();
    });
  }
  private async enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.queue.catch(() => undefined).then(operation);
    this.queue = next;
    await next;
  }
}

export interface PromptLibraryView {
  root: HTMLElement;
  trigger: HTMLButtonElement;
  updateDraft(text: string, isCommand: boolean): void;
  close(): void;
  dispose(): void;
}

export function createPromptLibrary(
  store: PromptLibraryStore,
  onInsert: (prompt: LibraryPrompt) => void,
  onError: (message: string) => void
): PromptLibraryView {
  const root = el('section', {
    class: 'sb-library', hidden: '', role: 'region', 'aria-label': 'Prompt Library'
  });
  const trigger = el('button', {
    class: 'sb-library-trigger', type: 'button',
    'aria-label': 'Abrir biblioteca de prompts', 'aria-expanded': 'false',
    title: 'Buscar y guardar prompts'
  }, 'Prompts');
  // PromptLibraryTrigger uses a small library icon (Hugeicons in the React source).
  // Inline icon keeps JupyterLite free of a second React bundle.
  trigger.insertAdjacentHTML('afterbegin', '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.5h5a3 3 0 0 1 3 3v11h-5a3 3 0 0 0-3 1V5.5Zm17 0h-5a3 3 0 0 0-3 3v11h5a3 3 0 0 1 3 1V5.5Z"/></svg>');
  const search = el('input', {
    type: 'search', class: 'sb-library-search-input',
    'aria-label': 'Search prompts', placeholder: 'Search prompts...'
  });
  const results = el('div', { class: 'sb-library-results', role: 'list' });
  const create = el('button', { type: 'button', class: 'sb-library-create' }, 'New Prompt');
  create.insertAdjacentHTML('afterbegin', '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>');
  const dialog = el('dialog', {
    class: 'sb-library-dialog', 'aria-label': 'Create Prompt'
  });
  const name = el('input', {
    type: 'text', required: '', maxlength: '80', 'aria-label': 'Title',
    placeholder: 'e.g., Code Review'
  });
  const description = el('input', {
    type: 'text', maxlength: '180', required: '', 'aria-label': 'Description',
    placeholder: 'e.g., Review code for best practices'
  });
  const content = el('textarea', {
    required: '', maxlength: '20000', rows: '7',
    'aria-label': 'Prompt', placeholder: 'Enter the prompt text...'
  });
  const category = el('input', {
    type: 'text', maxlength: '60', 'aria-label': 'Category (optional)',
    placeholder: 'e.g., Development'
  });
  const submit = el('button', { type: 'submit', class: 'sb-library-save' }, 'Create');
  const cancel = el('button', { type: 'button', class: 'sb-library-cancel' }, 'Cancel');
  const form = el('form', { class: 'sb-library-form' },
    el('h3', {}, 'Create Prompt'),
    el('p', { class: 'sb-library-form-description' },
      'Create a custom prompt template for quick access.'),
    el('label', {}, 'Title', name),
    el('label', {}, 'Description', description),
    el('label', {}, 'Prompt', content),
    el('label', {}, 'Category (optional)', category),
    el('div', { class: 'sb-library-form-actions' }, cancel, submit)
  );
  dialog.append(form);
  // Cult UI PromptLibraryContent: Command input, 256px scrollable list,
  // categorized CommandItems and a fixed New Prompt footer. No invented header.
  const searchRow = el('label', { class: 'sb-library-search' },
    el('span', { 'aria-hidden': 'true' }, '⌕'), search);
  const footer = el('footer', { class: 'sb-library-footer' }, create);
  root.append(searchRow, results, footer);
  // Dialogs are portaled outside the popover as in the original shadcn Dialog;
  // closing the popover must not hide the dialog's accessibility tree.
  document.body.append(dialog);

  let draft = '';
  let manual = false;
  let isCommand = false;
  let lastSelected: LibraryPrompt | null = null;

  // Radix PopoverContent normally avoids viewport collisions. In the native
  // Jupyter host, keep side="top" wherever it fits and flip only when the
  // scrolling work area cannot show the full popup above the input.
  function placePopover(): void {
    const host = root.parentElement;
    const workArea = root.closest('.sb-panel');
    if (!host || !workArea || root.hidden) return;
    const anchor = host.getBoundingClientRect();
    const viewport = workArea.getBoundingClientRect();
    const height = root.getBoundingClientRect().height;
    const above = anchor.top - Math.max(viewport.top, 0) - 8;
    const below = Math.min(viewport.bottom, window.innerHeight) - anchor.bottom - 8;
    root.classList.toggle('sb-library--below', above < height && below > above);
  }
  function reveal(): void {
    root.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  }
  function close(): void {
    root.hidden = true;
    manual = false;
    search.value = '';
    trigger.setAttribute('aria-expanded', 'false');
  }
  function makeRow(item: LibraryPrompt): HTMLElement {
    const entry = el('div', { class: 'sb-library-item', role: 'listitem',
      'data-state': lastSelected?.id === item.id ? 'selected' : 'idle' });
    const btn = el('button', { class: 'sb-library-entry', type: 'button',
      title: 'Insertar prompt en la caja' },
      el('span', { class: 'sb-library-entry-title' }, item.title),
      el('span', { class: 'sb-library-entry-description' }, item.description));
    btn.addEventListener('click', () => {
      lastSelected = item;
      onInsert(item);
      close();
    });
    entry.append(btn);
    // Cult UI PromptLibraryHoverCard: full prompt preview on hover/focus.
    if (item.prompt) {
      const preview = el('aside', { class: 'sb-library-preview', hidden: '',
        'aria-label': 'Prompt preview' },
        el('strong', {}, item.title),
        el('p', { class: 'sb-library-preview-description' }, item.description),
        el('p', { class: 'sb-library-preview-body' }, item.prompt),
        el('span', {}, 'Category: ' + item.category));
      // Like Cult UI's HoverCard portal: keep the preview OUTSIDE the
      // scrollable CommandList so it cannot be clipped by max-h-64 overflow.
      root.append(preview);
      const showPreview = () => {
        const row = entry.getBoundingClientRect();
        const popup = root.getBoundingClientRect();
        const onRight = row.right + 328 <= window.innerWidth - 8;
        preview.style.left = onRight ? 'calc(100% + 8px)' : 'calc(-100% - 8px)';
        preview.style.top = Math.max(0, row.top - popup.top) + 'px';
        preview.hidden = false;
      };
      const hidePreview = () => { preview.hidden = true; };
      btn.addEventListener('mouseenter', showPreview);
      btn.addEventListener('mouseleave', hidePreview);
      btn.addEventListener('focus', showPreview);
      btn.addEventListener('blur', hidePreview);
    }
    if (item.isCustom) {
      const remove = el('button', { type: 'button', class: 'sb-library-remove',
        'aria-label': 'Eliminar prompt personalizado: ' + item.title }, '×');
      remove.addEventListener('click', () => {
        if (!window.confirm('¿Eliminar el prompt personalizado "' + item.title + '"?')) return;
        void store.remove(item.id).catch(e => onError((e as Error).message));
      });
      entry.append(remove);
    }
    return entry;
  }
  function render(): void {
    if (root.hidden) return;
    const manualQuery = search.value.trim();
    const items = manualQuery
      ? rankPrompts(store.all, manualQuery)
      : manual ? store.all : rankPrompts(store.all, draft);
    results.replaceChildren();
    root.querySelectorAll('.sb-library-preview').forEach(n => n.remove());
    for (const category of GROUPS) {
      const members = items.filter(p => category === 'Custom' ? p.isCustom : p.category === category);
      if (!members.length) continue;
      results.append(el('section', { class: 'sb-library-group', 'aria-label': category },
        el('h4', {}, category), ...members.map(makeRow)));
    }
    if (!items.length) {
      results.append(el('p', { class: 'sb-library-empty' },
        'No prompts found.'));
    }
    root.setAttribute('data-last-selected', lastSelected?.id || '');
    requestAnimationFrame(placePopover);
  }
  trigger.addEventListener('click', () => {
    if (!root.hidden && manual) { close(); return; }
    manual = true;
    reveal();
    render();
    search.focus();
  });
  search.addEventListener('input', render);
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !dialog.open) {
      event.preventDefault();
      close();
      trigger.focus();
      return;
    }
    // shadcn CommandItem keyboard semantics for accessible Jupyter users.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const entries = Array.from(results.querySelectorAll<HTMLButtonElement>('.sb-library-entry'));
      if (!entries.length) return;
      const current = entries.indexOf(document.activeElement as HTMLButtonElement);
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = current < 0 ? (direction === 1 ? 0 : entries.length - 1)
        : (current + direction + entries.length) % entries.length;
      entries[next].focus();
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && document.activeElement === search) {
      const first = results.querySelector<HTMLButtonElement>('.sb-library-entry');
      if (first) { event.preventDefault(); first.click(); }
    }
  });
  create.addEventListener('click', () => {
    close();
    dialog.showModal();
    name.focus();
  });
  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!name.value.trim() || !description.value.trim() || !content.value.trim()) return;
    submit.disabled = true;
    void store.create(name.value, description.value, content.value, category.value)
      .then(() => { form.reset(); dialog.close(); manual = true; reveal(); render(); })
      .catch(e => onError((e as Error).message))
      .finally(() => { submit.disabled = false; });
  });
  const unsubscribe = store.subscribe(render);
  void store.load().catch(e => onError('No se pudo cargar la biblioteca: ' + (e as Error).message));

  return {
    root, trigger,
    updateDraft(text: string, command: boolean): void {
      draft = text.slice(-600);
      isCommand = command;
      if (isCommand || !text.trim()) {
        if (!manual) close();
        return;
      }
      if (!manual) { reveal(); render(); }
      else render();
    },
    close,
    dispose(): void { unsubscribe(); if (dialog.open) dialog.close(); dialog.remove(); root.remove(); trigger.remove(); }
  };
}
