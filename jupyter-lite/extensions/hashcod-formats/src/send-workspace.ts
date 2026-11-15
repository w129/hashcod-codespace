import type { JupyterFrontEnd } from '@jupyterlab/application';
import { Dialog, showDialog, ToolbarButton, Notification } from '@jupyterlab/apputils';
import type { Contents } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';
import JSZip from 'jszip';
import { jupyterWorkspace } from './account-drive';
import { rocketSvg } from './tokenization-icon';

const zipType = 'application/zip';
const maximum = 50_000_000;
const endpoint = '/api/hashcod-shared-upload?action=';
const rocket = new LabIcon({ name: 'hashcod:send-workspace', svgstr: rocketSvg });

async function post(path: string, workspace: string, body: object | Blob, extra: Record<string, string> = {}) {
  const binary = body instanceof Blob;
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Jupyter-Workspace': workspace,
      'Content-Type': binary ? 'application/octet-stream' : 'application/json', ...extra },
    body: binary ? body : JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'El servicio de tokenización no respondió.');
  return data;
}

async function workspaceFiles(contents: Contents.IManager): Promise<Contents.IModel[]> {
  const files: Contents.IModel[] = [];
  const dirs = [''];
  const seen = new Set<string>();
  while (dirs.length) {
    const path = dirs.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const directory = await contents.get(path, { content: true });
    if (!Array.isArray(directory.content)) throw new Error('No se pudo leer una carpeta de la tablilla.');
    for (const item of directory.content as Contents.IModel[]) {
      if (!item.path || item.path.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\'))) {
        throw new Error('La tablilla contiene una ruta de archivo inválida.');
      }
      if (item.type === 'directory') dirs.push(item.path);
      else files.push(item);
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

async function archive(contents: Contents.IManager, files: Contents.IModel[]): Promise<Blob> {
  const zip = new JSZip();
  let size = 0;
  for (const file of files) {
    const item = await contents.get(file.path, { content: true });
    if (item.type === 'directory' || item.content == null) throw new Error('No se pudo leer ' + file.path);
    const base64 = item.format === 'base64';
    const content = item.format === 'json' ? JSON.stringify(item.content, null, 2) : item.content;
    if (typeof content !== 'string') throw new Error('Formato de archivo no válido: ' + file.path);
    size += base64 ? Math.ceil(content.length * 0.75) : new TextEncoder().encode(content).byteLength;
    if (size > maximum) throw new Error('Los archivos superan el límite de 50 MB de Files.');
    zip.file(file.path, content, { base64 });
  }
  const blob = await zip.generateAsync({ type: 'blob', mimeType: zipType });
  if (blob.size > maximum) throw new Error('El ZIP supera el límite de 50 MB de Files.');
  return blob;
}

class RequestForm extends Widget {
  private email = document.createElement('input');
  private phone = document.createElement('input');
  constructor(files: Contents.IModel[], saved?: { email: string; phone: string }) {
    super();
    const info = document.createElement('p');
    info.textContent = 'Se enviarán los ' + files.length + ' archivos de la tablilla, incluidas sus subcarpetas, como un ZIP protegido.';
    const list = document.createElement('ul');
    list.style.maxHeight = '12em';
    list.style.overflow = 'auto';
    for (const file of files) {
      const row = document.createElement('li');
      row.textContent = file.path;
      list.append(row);
    }
    this.email.type = 'email';
    this.email.maxLength = 254;
    this.email.value = saved?.email ?? '';
    this.phone.type = 'tel';
    this.phone.maxLength = 32;
    this.phone.value = saved?.phone ?? '';
    const contact = document.createElement('div');
    for (const [title, input] of [['Correo', this.email], ['Teléfono con código de país', this.phone]] as const) {
      const label = document.createElement('label');
      label.style.display = 'block';
      label.textContent = title + ' ';
      input.required = true;
      label.append(input);
      contact.append(label);
    }
    this.node.append(info, list, contact);
  }

  getValue() {
    return { email: this.email.value.trim(), phone: this.phone.value.trim() };
  }
}

export function registerWorkspaceTokenization(app: JupyterFrontEnd): void {
  let busy = false;
  let pending: { workspace: string; id: string; code: string; blob: Blob; name: string;
    files: Contents.IModel[]; email: string; phone: string; uploadUrl?: string; ticket?: string; transferred?: boolean } | undefined;
  const button = new ToolbarButton({
    icon: rocket,
    tooltip: 'Enviar toda la tablilla a tokenización',
    onClick: () => { void send(); }
  });
  button.id = 'hashcod-jupyter-tokenization';
  app.shell.add(button, 'top', { rank: 140 });

  async function send() {
    if (busy) return;
    busy = true;
    try {
      const session = await jupyterWorkspace();
      if (session.mode !== 'account') {
        throw new Error('Abre Jupyter MFA en hashcodcodespace.dev para enviar los archivos con tu cuenta.');
      }
      const workspace = session.workspace;
      const contents = app.serviceManager.contents;
      if (pending?.workspace !== workspace) pending = undefined;
      const files = pending?.files ?? await workspaceFiles(contents);
      if (!files.length) throw new Error('La tablilla no contiene archivos.');
      const answer = await showDialog({
        title: pending ? 'Reintentar solicitud de tokenización' : 'Enviar tablilla a tokenización',
        body: new RequestForm(files, pending),
        buttons: [Dialog.cancelButton({ label: 'Cancelar' }), Dialog.okButton({ label: 'Enviar solicitud' })]
      });
      if (!answer.button.accept || !answer.value) return;
      const { email, phone } = answer.value;
      const digits = phone.replace(/\D/g, '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[\d ()-]+$/.test(phone)
        || digits.length < 7 || digits.length > 15) throw new Error('Introduce un correo y un teléfono válidos.');
      const planResponse = await fetch('/api/platform-period', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-Hashcod-Jupyter-Workspace': workspace }
      });
      const plan = await planResponse.json().catch(() => null);
      if (!planResponse.ok || plan?.subscription?.tier !== 'pro') {
        throw new Error(plan?.error || 'Las solicitudes de tokenización requieren Hashcod Pro.');
      }
      if (!pending) {
        const blob = await archive(contents, files);
        const { code } = await post('/api/hashcod-file-code', workspace, { action: 'issue' });
        if (typeof code !== 'string' || !code) throw new Error('No se recibió el código del archivo.');
        const id = 'fv_' + crypto.randomUUID().replace(/-/g, '');
        pending = { workspace, id, code, blob, files, email, phone,
          name: 'Jupyter-MFA-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip' };
      }
      const entry = pending;
      entry.email = email;
      entry.phone = phone;
      if (!entry.transferred) {
        if (!entry.ticket || !entry.uploadUrl) {
          const prepared = await post(endpoint + 'prepare', workspace, {
            id: entry.id, name: entry.name, type: zipType, size: entry.blob.size, access_code: entry.code
          });
          if (typeof prepared.ticket !== 'string' || typeof prepared.uploadUrl !== 'string') {
            throw new Error('No se pudo preparar la carga del ZIP.');
          }
          entry.ticket = prepared.ticket;
          entry.uploadUrl = prepared.uploadUrl;
        }
        await post(endpoint + 'relay', workspace, entry.blob, { 'X-Upload-Url': entry.uploadUrl!, 'X-Upload-Type': zipType });
        entry.transferred = true;
      }
      if (entry.ticket) {
        const completed = await post(endpoint + 'complete', workspace, { ticket: entry.ticket });
        if (completed.file?.id !== entry.id) throw new Error('Files no confirmó el archivo de la tablilla.');
        entry.ticket = undefined;
      }
      const result = await post('/api/hashcod-tokenization', workspace, {
        action: 'submit', id: entry.id, code: entry.code, email, phone
      });
      const reference = result.request?.id;
      if (typeof reference !== 'string' || !reference) throw new Error('El servicio no devolvió una referencia.');
      pending = undefined;
      Notification.success('Solicitud enviada. Referencia: ' + reference, { autoClose: false });
    } catch (error) {
      Notification.error(error instanceof Error ? error.message : 'No se pudo enviar la tablilla.', { autoClose: false });
    } finally {
      busy = false;
    }
  }
}
