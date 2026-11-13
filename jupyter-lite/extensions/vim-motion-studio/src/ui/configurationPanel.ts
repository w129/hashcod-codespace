// Vim Motion Studio's configuration panel. Every control writes to JupyterLab's setting registry (persistent) and takes effect at
// once in every open editor; nothing here is decorative.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { Dialog, showDialog } from '@jupyterlab/apputils';
import { Widget } from '@lumino/widgets';
import { DEFAULT_MAPPINGS, LANGUAGES, type Mapping, type VimSettings } from '../settings/defaults';
import { expandLeader, parseVimrc } from '../settings/keymapParser';
import type { SettingsManager } from '../settings/settingsManager';
import { macroState, registerSnapshot, Vim } from '../core/vimEngine';
import { ENGINE_EX, EX_COMMANDS } from '../commands/exCommands';
import { EXTERNAL_EX } from '../core/vimEngine';
import { goStudioStatus } from '../integrations/goDevStudio';
import { badge, button, clear, h } from './dom';
import { vimIcon } from './icons';

export class ConfigPanel extends Widget {
  private body = h('div', { class: 'vms-panel__body' });
  private regs = h('div', { class: 'vms-card' });
  private problems: Array<{ mapping: Mapping; reason: string }> = [];

  constructor(private app: JupyterFrontEnd, private settings: SettingsManager, private editorCount: () => number) {
    super();
    this.id = 'vim-studio-config';
    this.addClass('vms-panel');
    this.title.label = 'Vim Motion Studio';
    this.title.icon = vimIcon;
    this.title.closable = true;
    const mark = h('span', { class: 'vms-panel__mark' });
    vimIcon.element({ container: mark, height: '40px', width: '40px' });
    this.node.append(h('header', { class: 'vms-panel__header' }, mark, h('div', null,
      h('h2', { class: 'vms-panel__title' }, 'Vim Motion Studio'),
      h('p', { class: 'vms-panel__subtitle' }, 'Edición modal Vim en los editores y celdas de notebooks de JupyterLab (motor @replit/codemirror-vim). Los cambios se guardan en la configuración de JupyterLab y se aplican al instante.'))), this.body);
    settings.onChange(() => this.render());
    this.render();
  }

  setProblems(p: Array<{ mapping: Mapping; reason: string }>): void { this.problems = p; if (this.isAttached) this.render(); }

  protected onAfterAttach(): void { this.render(); }

  refreshRegisters(): void {
    const ms = macroState();
    const regs = registerSnapshot();
    clear(this.regs, h('h3', { class: 'vms-card__title' }, 'Registros y macros'),
      h('p', { class: 'vms-muted' }, ms.recording ? `Grabando una macro en @${ms.register}. Pulsa q en el editor para terminar.` : 'Graba con qa … q, reproduce con @a, repite con @@. Copia a un registro con "ayy, pega con "ap.'),
      regs.length ? h('table', { class: 'vms-table' }, h('thead', null, h('tr', null, h('th', null, 'Registro'), h('th', null, 'Contenido'), h('th', null, ''))),
        h('tbody', null, ...regs.map(r => h('tr', null, h('td', null, h('code', null, r.name === '"' ? '"" (sin nombre)' : '"' + r.name), r.linewise ? badge('líneas', 'muted') : null, r.macro ? badge('macro', 'info') : null),
          h('td', null, h('code', { class: 'vms-reg' }, r.text.length > 160 ? r.text.slice(0, 160) + '…' : r.text)),
          h('td', null, /[a-z]/.test(r.name) ? button('Vaciar', () => { Vim.getRegisterController().getRegister(r.name).setText(''); this.refreshRegisters(); }, 'ghost') : null))))) : h('p', { class: 'vms-muted' }, 'Todos los registros están vacíos.'),
      button('Actualizar', () => this.refreshRegisters(), 'ghost'));
  }

  private toggle(label: string, key: keyof VimSettings, hint?: string): HTMLElement {
    const s = this.settings.current;
    const input = h('input', { type: 'checkbox', role: 'switch', checked: !!s[key] }) as HTMLInputElement;
    input.addEventListener('change', () => void this.settings.set(key, input.checked as never));
    return h('label', { class: 'vms-switch' }, input, h('span', null, h('strong', null, label), hint ? h('span', { class: 'vms-muted' }, hint) : null));
  }

  private number(label: string, key: 'macroKeyLimit' | 'substitutePreviewThreshold', min: number, max: number): HTMLElement {
    const input = h('input', { class: 'vms-input', type: 'number', min: String(min), max: String(max), value: String(this.settings.current[key]) }) as HTMLInputElement;
    input.addEventListener('change', () => { const v = Math.min(max, Math.max(min, parseInt(input.value, 10) || min)); void this.settings.set(key, v); });
    return h('label', { class: 'vms-field' }, h('span', { class: 'vms-field__label' }, label), input);
  }

  private render(): void {
    const s = this.settings.current;
    const leader = h('select', { class: 'vms-input' }, ...[['Space', 'Espacio'], [',', ','], ['\\', '\\'], [';', ';']].map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    leader.value = s.leaderKey;
    leader.addEventListener('change', () => void this.settings.set('leaderKey', leader.value as VimSettings['leaderKey']));
    const launcher = h('select', { class: 'vms-input' }, h('option', { value: 'panel' }, 'Abrir este panel'), h('option', { value: 'toggle' }, 'Activar o desactivar Vim')) as HTMLSelectElement;
    launcher.value = s.launcherAction;
    launcher.addEventListener('change', () => void this.settings.set('launcherAction', launcher.value as VimSettings['launcherAction']));

    const state = h('section', { class: 'vms-card' },
      h('div', { class: 'vms-row vms-row--between' }, h('h3', { class: 'vms-card__title' }, 'Estado'),
        badge(s.enabled ? 'Vim activado' : 'Vim desactivado', s.enabled ? 'ok' : 'muted'),
        badge(this.settings.persistent ? 'se guarda entre sesiones' : 'solo esta sesión', this.settings.persistent ? 'info' : 'warn'),
        h('span', { class: 'vms-muted' }, `${this.editorCount()} editores conectados`)),
      this.toggle('Activar Vim', 'enabled', 'en todos los editores y celdas compatibles; se apaga al instante'),
      this.toggle('Empezar en modo INSERTAR al abrir un archivo', 'startInInsert'),
      this.toggle('Indicador de modo en la barra inferior', 'showModeIndicator'),
      this.toggle('Números de línea relativos', 'relativeLineNumbers', 'como :set relativenumber en todos los editores'),
      this.toggle('Macros', 'enableMacros', 'qa … q, @a, @@'),
      this.toggle('Comandos de Go Dev Studio', 'enableGoStudioCommands', ':GoTest, <leader>gt…'),
      h('div', { class: 'vms-grid' },
        h('label', { class: 'vms-field' }, h('span', { class: 'vms-field__label' }, 'Tecla líder'), leader),
        this.number('Teclas como máximo por macro', 'macroKeyLimit', 100, 100000),
        this.number('Vista previa de :s desde (coincidencias)', 'substitutePreviewThreshold', 1, 10000),
        h('label', { class: 'vms-field' }, h('span', { class: 'vms-field__label' }, 'La tarjeta del Launcher'), launcher)));

    const langs = h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Por tipo de archivo'),
      h('p', { class: 'vms-muted' }, 'Vim edita texto: estar aquí no significa que el lenguaje se ejecute. Dua se edita como texto hasta tener su gramática.'),
      h('div', { class: 'vms-langs' }, ...LANGUAGES.map(([ext, name]) => {
        const input = h('input', { type: 'checkbox', checked: s.languages[ext] !== false }) as HTMLInputElement;
        input.addEventListener('change', () => void this.settings.set('languages', { ...this.settings.current.languages, [ext]: input.checked }));
        return h('label', { class: 'vms-check' }, input, h('code', null, ext), ' ', name);
      })));

    clear(this.body, state, langs, this.mappingsCard(), this.vimrcCard(), this.regs, this.goCard(), this.cheatSheet(),
      h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Restaurar'), h('p', { class: 'vms-muted' }, 'Vuelve a los valores por defecto (Vim desactivado, atajos originales). Tus archivos no cambian.'),
        button('Restaurar valores por defecto', () => void this.reset(), 'danger')));
    this.refreshRegisters();
  }

  private mappingsCard(): HTMLElement {
    const s = this.settings.current;
    const cmds = new Set(this.app.commands.listCommands());
    const list = h('datalist', { id: 'vms-commands' }, ...[...cmds].sort().map(c => h('option', { value: c })));
    const mode = h('select', { class: 'vms-input' }, ...['normal', 'insert', 'visual'].map(m => h('option', { value: m }, m))) as HTMLSelectElement;
    const keys = h('input', { class: 'vms-input', placeholder: '<leader>t', spellcheck: false }) as HTMLInputElement;
    const action = h('select', { class: 'vms-input' }, h('option', { value: 'command' }, 'comando de JupyterLab'), h('option', { value: 'keys' }, 'otras teclas')) as HTMLSelectElement;
    const target = h('input', { class: 'vms-input vms-input--wide', placeholder: 'godev:test-lab o dd', list: 'vms-commands', spellcheck: false }) as HTMLInputElement;
    const add = () => {
      const m: Mapping = { mode: mode.value as Mapping['mode'], keys: keys.value.trim(), action: action.value as Mapping['action'], target: target.value.trim() };
      if (!m.keys || !m.target) return;
      void this.settings.set('mappings', [...this.settings.current.mappings.filter(x => !(x.keys === m.keys && x.mode === m.mode)), m]);
    };
    return h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Atajos'),
      h('p', { class: 'vms-muted' }, `<leader> es ahora «${s.leaderKey === 'Space' ? 'Espacio' : s.leaderKey}». Los comandos se llaman por su identificador registrado; si falta, se indica.`),
      list,
      h('div', { class: 'vms-tablewrap' }, h('table', { class: 'vms-table' },
        h('thead', null, h('tr', null, ...['Modo', 'Teclas', 'Acción', 'Estado', ''].map(t => h('th', null, t)))),
        h('tbody', null, ...s.mappings.map(m => {
          const problem = this.problems.find(p => p.mapping.keys === m.keys && p.mapping.mode === m.mode);
          const ok = m.action === 'keys' || cmds.has(m.target);
          return h('tr', null, h('td', null, m.mode), h('td', null, h('code', null, expandLeader(m.keys, s.leaderKey))),
            h('td', null, m.action === 'command' ? h('code', null, m.target) : ['teclas ', h('code', null, m.target)]),
            h('td', null, problem ? badge(problem.reason, 'error') : ok ? badge('activo', 'ok') : badge('comando no disponible', 'warn')),
            h('td', null, button('Quitar', () => void this.settings.set('mappings', this.settings.current.mappings.filter(x => x !== m)), 'ghost')));
        })))),
      h('div', { class: 'vms-row' }, mode, keys, action, target, button('Añadir', add, 'primary'), button('Atajos originales', () => void this.settings.set('mappings', DEFAULT_MAPPINGS), 'ghost')));
  }

  private vimrcCard(): HTMLElement {
    const ta = h('textarea', { class: 'vms-textarea', rows: 6, spellcheck: false, placeholder: 'let mapleader = " "\nnnoremap <leader>w :w<CR>\nnmap <leader>t :VmsRun godev:test-lab<CR>\nset relativenumber' }) as HTMLTextAreaElement;
    ta.value = this.settings.current.vimrc;
    const report = h('div', { class: 'vms-report', role: 'status' });
    const run = async () => {
      const p = parseVimrc(ta.value);
      const s = this.settings.current;
      const merged = [...s.mappings.filter(m => !p.mappings.some(n => n.keys === m.keys && n.mode === m.mode)), ...p.mappings];
      await this.settings.set('mappings', merged);
      if (p.leader) await this.settings.set('leaderKey', p.leader as VimSettings['leaderKey']);
      for (const o of p.options) if (o.name === 'relativenumber') await this.settings.set('relativeLineNumbers', !!o.value);
      await this.settings.set('vimrc', ta.value);
      clear(report, h('p', null, `Importados ${p.mappings.length} mapeos${p.leader ? ', tecla líder' : ''}${p.options.length ? `, ${p.options.length} opciones` : ''}.`),
        p.ignored.length ? h('ul', { class: 'vms-ignored' }, ...p.ignored.map(i => h('li', null, i.line ? `línea ${i.line}: ` : '', h('code', null, i.text), ' — ', i.reason))) : null);
    };
    return h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Importar .vimrc / .ideavimrc'),
      h('p', { class: 'vms-muted' }, 'Pega su contenido. Solo se aceptan mapeos (map, nnoremap, imap, vnoremap…), set number / relativenumber y mapleader. Nada que ejecute comandos del sistema (:!, system(), :source, :autocmd…); cada línea rechazada dice por qué. No se lee ningún archivo por sí solo.'),
      ta, h('div', { class: 'vms-row' }, button('Importar', () => void run(), 'primary')), report);
  }

  private goCard(): HTMLElement {
    const st = goStudioStatus(this.app);
    return h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Go Dev Studio'),
      h('table', { class: 'vms-table' }, h('tbody', null, ...st.map(g => h('tr', null, h('td', null, h('code', null, ':' + g.name)), h('td', null, g.tool),
        h('td', null, g.available ? badge('disponible', 'ok') : badge('no instalado', 'warn')),
        h('td', null, g.available ? button('Abrir', () => void this.app.commands.execute(g.command), 'ghost') : null))))));
  }

  private cheatSheet(): HTMLElement {
    const rows: Array<[string, string]> = [
      ['Modos', 'i a o insertar · v visual · V líneas · Ctrl+V bloque · R reemplazar · Esc normal'],
      ['Movimientos', 'h j k l · w b e · 0 $ ^ · gg G · % · f<c> t<c> ; , · 5j 3w 10G'],
      ['Operadores', 'dd yy p P x · dw cw ciw di( ci" · > < · u deshacer · Ctrl+R rehacer · . repetir'],
      ['Buscar', '/patrón ?patrón · n N · * # · :noh'],
      ['Sustituir', ':%s/viejo/nuevo/g · :%s/viejo/nuevo/gc confirma cada una · vista previa si son muchas'],
      ['Macros', 'qa … q grabar · @a reproducir · @@ repetir · "ayy "ap registros'],
      ['Ex de JupyterLab', EX_COMMANDS.map(c => ':' + c.prefix).join(' · ')],
      ['Ex del motor', ENGINE_EX.join(' · ')],
      ...(EXTERNAL_EX.size ? [['Ex de otras extensiones', [...EXTERNAL_EX.keys()].map(n => ':' + n).join(' · ')] as [string, string]] : []),
      ['Notebooks', 'Esc sale de INSERT/VISUAL; otro Esc en NORMAL sale de la celda. Mayús+Enter, Ctrl+Enter y Ctrl+S siguen igual.'],
    ];
    return h('section', { class: 'vms-card' }, h('h3', { class: 'vms-card__title' }, 'Chuleta'),
      h('dl', { class: 'vms-cheats' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
  }

  private async reset(): Promise<void> {
    const r = await showDialog({ title: 'Restaurar Vim Motion Studio', body: 'Se borran tus ajustes y atajos de Vim Motion Studio y vuelven los valores por defecto.', buttons: [Dialog.cancelButton({ label: 'Cancelar' }), Dialog.warnButton({ label: 'Restaurar' })] });
    if (r.button.accept) await this.settings.reset();
  }
}
