import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ILauncher } from '@jupyterlab/launcher';
import { INotebookTracker, type NotebookPanel } from '@jupyterlab/notebook';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

import { notebookSkills, suggest, teach, type Suggestion } from './notebook-learning';

const OPEN = 'metis:open';
const icon = new LabIcon({
  name: 'metis:studio',
  svgstr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#e87529" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19V8l7 5 7-5v11M5 8l7-4 7 4M12 13v6"/><circle cx="5" cy="19" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="19" cy="19" r="1"/></svg>'
});

const modes = {
  Chat: 'Responde a la consulta sobre el notebook.',
  Planner: 'Crea un plan editable en Markdown, con pasos, dependencias y criterios de verificación.',
  Coder: 'Devuelve solo el contenido de una nueva celda de código, sin cercas Markdown. No indiques que el código se ejecutó.',
  Reviewer: 'Revisa la celda, cita fragmentos concretos y distingue riesgos de errores comprobables.',
  Tester: 'Propón pruebas reproducibles y resultados esperados. No afirmes que se ejecutaron.'
};
type Mode = keyof typeof modes;
type Provider = { id: string; label: string; connected: boolean };
type ApiResult = { ok: boolean; error?: string; providers?: Provider[]; content?: string };

function element<K extends keyof HTMLElementTagNameMap>(tag: K, label = '') {
  const node = document.createElement(tag);
  node.textContent = label;
  return node;
}

async function request(path: string, options?: RequestInit): Promise<ApiResult> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
  const data = await response.json().catch(() => null) as ApiResult | null;
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || 'El servicio de IA no está disponible (HTTP ' + response.status + ').');
  }
  return data;
}

class MetisPanel extends Widget {
  private mode: Mode = 'Chat';
  private operation?: AbortController;
  private target?: NotebookPanel;
  private models = element('select');
  private context = element('input');
  private contextLabel = element('label');
  private source = element('textarea');
  private result = element('textarea');
  private history = element('div');
  private status = element('p');
  private send = element('button', 'Enviar');
  private stop = element('button', 'Cancelar espera');
  private insert = element('button', 'Insertar como nueva celda');
  private check = element('button', 'Comprobar notebook');
  private lastMode?: Mode;
  private tabs = new Map<Mode, HTMLButtonElement>();
  private learningRequest?: AbortController;
  private recommendation?: Suggestion;
  private learnButton = element('button', 'Sugerir modo con minired');
  private learnedMode = element('select');
  private applyMode = element('button', 'Usar modo');
  private saveFeedback = element('button', 'Guardar ejemplo');
  private learnStatus = element('p');
  private insertTarget?: NotebookPanel;

  constructor(private readonly tracker: INotebookTracker, private readonly reveal: () => void) {
    super();
    this.id = 'hashcod-metis-studio';
    this.title.label = 'Metis AI Studio';
    this.title.caption = 'Metis AI Studio';
    this.title.icon = icon;
    this.addClass('metis-studio');
    const heading = element('header');
    icon.element({ container: heading, height: '26px', width: '26px' });
    const close = element('button', 'Ocultar');
    close.onclick = () => { this.operation?.abort(); this.resetLearning(); this.hide(); };
    heading.append(element('h2', 'Metis AI Studio'), close);

    const nav = element('nav');
    nav.setAttribute('aria-label', 'Herramientas de Metis');
    for (const name of Object.keys(modes) as Mode[]) {
      const button = element('button', name);
      button.setAttribute('aria-pressed', String(name === this.mode));
      this.tabs.set(name, button);
      button.onclick = () => this.selectMode(name);
      nav.append(button);
    }

    const learning = element('details');
    learning.append(element('summary', 'Aprendizaje del notebook'));
    learning.append(element('p', 'Envía el tipo de celda y señales de ejecución a la minired de tu cuenta. Guarda el modo correcto como ejemplo para el próximo entrenamiento.'));
    this.learnedMode.setAttribute('aria-label', 'Modo correcto de Metis');
    this.learnStatus.setAttribute('role', 'status');
    this.learnButton.onclick = () => void this.learn();
    this.applyMode.onclick = () => {
      const mode = this.recommendation?.roles.find(role => role === this.learnedMode.value);
      if (mode) this.selectMode(mode);
    };
    this.saveFeedback.onclick = () => void this.saveExample();
    learning.append(this.learnButton, this.learnedMode, this.applyMode, this.saveFeedback, this.learnStatus);
    this.history.className = 'metis-history';
    this.history.setAttribute('aria-label', 'Historial de la sesión');
    this.history.setAttribute('aria-live', 'polite');
    this.context.type = 'checkbox';
    this.contextLabel.append(this.context, document.createTextNode(' Enviar la celda activa al proveedor seleccionado'));
    this.source.placeholder = 'Escribe una instrucción para el notebook';
    this.source.setAttribute('aria-label', 'Instrucción');
    this.result.setAttribute('aria-label', 'Respuesta editable');
    this.result.rows = 7;
    this.result.hidden = true;
    this.result.oninput = () => this.refresh();
    this.models.setAttribute('aria-label', 'Modelo conectado en Hashcod');
    this.models.onchange = () => this.refresh();
    const reload = element('button', 'Actualizar modelos');
    reload.onclick = () => void this.loadModels();
    this.status.setAttribute('role', 'status');
    this.send.onclick = () => void this.run();
    this.stop.onclick = () => this.operation?.abort();
    this.insert.onclick = () => this.insertCell();
    this.check.onclick = () => this.checkNotebook();
    const actions = element('footer');
    actions.append(this.send, this.stop, this.insert, this.check);
    this.node.append(heading, nav, learning, this.contextLabel, this.history, this.result, this.source, this.models, reload, actions, this.status);
    tracker.currentChanged.connect(this.updateTarget, this);
    tracker.activeCellChanged.connect(this.clearContext, this);
    this.updateTarget();
  }

  open() {
    this.show();
    this.reveal();
    void this.loadModels();
  }

  override dispose() {
    this.operation?.abort();
    this.learningRequest?.abort();
    this.tracker.currentChanged.disconnect(this.updateTarget, this);
    this.tracker.activeCellChanged.disconnect(this.clearContext, this);
    super.dispose();
  }

  private updateTarget() {
    const notebook = this.tracker.currentWidget;
    this.target = notebook && !notebook.isDisposed ? notebook : undefined;
    this.clearContext();
    this.refresh();
  }

  private clearContext() {
    this.context.checked = false;
    this.resetLearning();
  }

  private resetLearning() {
    this.learningRequest?.abort();
    this.recommendation = undefined;
    this.learnStatus.textContent = '';
    this.refreshLearning();
  }

  private selectMode(mode: Mode) {
    this.mode = mode;
    for (const [name, button] of this.tabs) button.setAttribute('aria-pressed', String(name === mode));
    this.refresh();
  }

  private refreshLearning() {
    this.learnButton.disabled = !this.target?.content.activeCell || !!this.learningRequest;
    this.learnedMode.hidden = this.applyMode.hidden = this.saveFeedback.hidden = !this.recommendation;
    this.learnedMode.disabled = this.applyMode.disabled = this.saveFeedback.disabled = !!this.learningRequest;
  }

  private async learn() {
    const cell = this.target?.content.activeCell;
    if (!cell || this.learningRequest) return;
    const metadata = cell.model.sharedModel.toJSON();
    const hasError = Array.isArray(metadata.outputs) && metadata.outputs.some(output =>
      output && typeof output === 'object' && 'output_type' in output && output.output_type === 'error');
    const executed = typeof metadata.execution_count === 'number';
    const skills = notebookSkills(metadata.cell_type, hasError, executed);
    this.recommendation = undefined;
    const controller = new AbortController();
    this.learningRequest = controller;
    this.learnStatus.textContent = 'Consultando la minired…';
    this.refreshLearning();
    try {
      const prediction = await suggest(skills, controller.signal);
      if (controller.signal.aborted) return;
      this.recommendation = prediction;
      this.learnedMode.replaceChildren(...prediction.roles.map(role => new Option(role, role)));
      this.learnedMode.value = prediction.mode;
      this.learnStatus.textContent = 'Modo sugerido: ' + prediction.mode + '.';
    } catch (error) {
      if (!controller.signal.aborted) this.learnStatus.textContent = String(error);
    } finally {
      this.learningRequest = undefined;
      if (!this.isDisposed) this.refreshLearning();
    }
  }

  private async saveExample() {
    const prediction = this.recommendation;
    const mode = prediction?.roles.find(role => role === this.learnedMode.value);
    if (!prediction || !mode || this.learningRequest) return;
    const controller = new AbortController();
    this.learningRequest = controller;
    this.refreshLearning();
    try {
      await teach(prediction.id, mode, controller.signal);
      if (controller.signal.aborted) return;
      this.recommendation = undefined;
      this.learnStatus.textContent = 'Ejemplo guardado para el próximo entrenamiento: ' + mode + '.';
    } catch (error) {
      if (!controller.signal.aborted) this.learnStatus.textContent = String(error);
    } finally {
      this.learningRequest = undefined;
      if (!this.isDisposed) this.refreshLearning();
    }
  }

  private refresh() {
    this.refreshLearning();
    this.context.disabled = !this.target || !!this.operation;
    this.contextLabel.title = this.target?.context.path || 'Abre un notebook para compartir una celda';
    this.send.disabled = !this.models.value || !!this.operation;
    this.stop.hidden = !this.operation;
    this.check.hidden = this.mode !== 'Tester';
    this.check.disabled = !this.target || !!this.operation;
    this.insert.hidden = !this.lastMode || !['Coder', 'Planner'].includes(this.lastMode);
    this.insert.disabled = !this.insertTarget || this.insertTarget !== this.target || !this.result.value.trim() || !!this.operation;
  }

  private async loadModels() {
    try {
      const data = await request('/api/ai/status');
      if (this.isDisposed) return;
      const connected = (data.providers ?? []).filter(provider => provider.connected);
      const selected = this.models.value;
      this.models.replaceChildren(...connected.map(provider => new Option(provider.label, provider.id)));
      if (connected.some(provider => provider.id === selected)) this.models.value = selected;
      if (!connected.length) this.models.append(new Option('Sin modelos conectados', ''));
      if (!this.operation) this.status.textContent = connected.length ? 'Modelo disponible en Hashcod.' : 'Conecta un modelo en el chat de Hashcod para usar IA.';
    } catch (error) {
      if (!this.isDisposed && !this.operation) this.status.textContent = String(error);
    } finally {
      if (!this.isDisposed) this.refresh();
    }
  }

  private async run() {
    const prompt = this.source.value.trim();
    if (!prompt || !this.models.value || this.operation) return;
    const mode = this.mode;
    const notebook = this.target;
    const context = this.context.checked ? notebook?.content.activeCell?.model.sharedModel.getSource().slice(0, 4000) : '';
    const controller = new AbortController();
    this.operation = controller;
    this.status.textContent = mode + ' · esperando al proveedor…';
    this.addHistory('Tú · ' + prompt);
    this.source.value = '';
    this.refresh();
    try {
      const response = await request('/api/ai/complete', {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ provider: this.models.value, prompt: modes[mode] + '\n\n' + prompt, context })
      });
      if (this.isDisposed || controller.signal.aborted) return;
      if (!response.content?.trim()) throw new Error('El proveedor devolvió una respuesta vacía.');
      this.lastMode = mode;
      this.insertTarget = notebook;
      this.result.hidden = false;
      this.result.value = response.content;
      this.addHistory(mode + ' · ' + response.content);
      this.status.textContent = 'Respuesta recibida.';
    } catch (error) {
      if (this.isDisposed) return;
      this.status.textContent = controller.signal.aborted ? 'Espera cancelada en el navegador. El proveedor puede seguir procesando.' : String(error);
    } finally {
      this.operation = undefined;
      if (!this.isDisposed) this.refresh();
    }
  }

  private addHistory(message: string) {
    this.history.append(element('p', message));
    if (this.history.childElementCount > 24) this.history.firstElementChild?.remove();
    this.history.scrollTop = this.history.scrollHeight;
  }

  private insertCell() {
    const notebook = this.insertTarget;
    if (!notebook || notebook !== this.target || notebook.isDisposed || !this.result.value.trim() || !this.lastMode) return;
    const model = notebook.content.model?.sharedModel;
    if (!model || !window.confirm('¿Insertar una celda nueva en ' + notebook.context.path + '?')) return;
    const code = this.lastMode === 'Coder';
    const source = code ? this.result.value.replace(/^\s*```[^\n]*\n([\s\S]*?)\n```\s*$/, '$1') : this.result.value;
    model.insertCell(Math.max(0, notebook.content.activeCellIndex + 1), { cell_type: code ? 'code' : 'markdown', source });
    this.insertTarget = undefined;
    this.refresh();
    this.status.textContent = 'Celda insertada sin ejecutar. Guarda el notebook para conservarla.';
  }

  private checkNotebook() {
    const model = this.target?.content.model;
    if (!model) return;
    const cells = model.sharedModel.toJSON().cells;
    const errors = cells.flatMap((cell, index) => cell.cell_type === 'code' && Array.isArray(cell.outputs)
      && cell.outputs.some(output => output && typeof output === 'object'
        && 'output_type' in output && output.output_type === 'error') ? [index + 1] : []);
    const empty = cells.filter(cell => !String(cell.source).trim()).length;
    this.status.textContent = cells.length + ' celdas · ' + empty + ' vacías · errores guardados: ' + ([...new Set(errors)].join(', ') || 'ninguno') + '. Comprobación local sin ejecutar código.';
  }
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@hashcod/metis-ai-studio:plugin',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ILauncher],
  activate(app: JupyterFrontEnd, tracker: INotebookTracker, launcher: ILauncher | null) {
    let panel: MetisPanel | undefined;
    app.commands.addCommand(OPEN, {
      label: 'Metis AI Studio',
      caption: 'Trabaja con el notebook activo desde un panel lateral',
      icon,
      execute: () => {
        if (!panel || panel.isDisposed) {
          panel = new MetisPanel(tracker, () => app.shell.activateById(panel!.id));
          app.shell.add(panel, 'right', { rank: 950 });
        }
        panel.open();
      }
    });
    launcher?.add({ command: OPEN, rank: 80 });
    const bar = new Widget();
    bar.addClass('metis-topbar');
    const button = element('button');
    button.type = 'button';
    button.title = 'Metis AI Studio';
    button.setAttribute('aria-label', button.title);
    icon.element({ container: button, height: '19px', width: '19px' });
    button.onclick = () => void app.commands.execute(OPEN);
    bar.node.append(button);
    app.shell.add(bar, 'top', { rank: 113 });
  }
};
export default plugin;
