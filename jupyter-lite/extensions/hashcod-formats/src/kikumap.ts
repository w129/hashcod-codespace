/*
Original icon: KIKUmap, docs/brand/app-icon.svg at f99657337c69f08084e3c52e76124871453fe79b.
https://github.com/tang1693/KIKUmap

MIT License

Copyright (c) 2026 Yang Tang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget } from '@jupyterlab/apputils';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

const icon = new LabIcon({
  name: 'hashcod-formats:kikumap',
  // LabIcon decodes URI escapes before parsing the SVG. Preserve literal percentages.
  svgstr: encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1024 1024\" width=\"1024\" height=\"1024\" xmlns:c2pa=\"http://c2pa.org/manifest\"><metadata><c2pa:manifest>AAAWgmp1bWIAAAAeanVtZGMycGEAEQAQgAAAqgA4m3EDYzJwYQAAABZcanVtYgAAAEdqdW1kYzJtYQARABCAAACqADibcQN1cm46YzJwYToyMTJjMTlhMi1mMmZjLTRkY2EtODBiMy0xZWI3NzJkODBmY2MAAAADl2p1bWIAAAApanVtZGMyYXMAEQAQgAAAqgA4m3EDYzJwYS5hc3NlcnRpb25zAAAAALxqdW1iAAAARGp1bWRjYm9yABEAEIAAAKoAOJtxE2MycGEuaW5ncmVkaWVudC52MwAAAAAYYzJzaGrxki7Oio3PsgUJx3CxKJ8AAABwY2JvcqNpZGM6Zm9ybWF0bWltYWdlL3N2Zyt4bWxqaW5zdGFuY2VJRHgseG1wOmlpZDphZTEzNjQwNS1iNjU0LTQ2M2MtOTRhZC1mNWM2ZjBlNjk5YWVscmVsYXRpb25zaGlwaHBhcmVudE9mAAAB4mp1bWIAAABBanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5hY3Rpb25zLnYyAAAAABhjMnNoIaJASmqDd2BK30TdaOpiRgAAAZljYm9yomdhY3Rpb25zgqJmYWN0aW9ua2MycGEub3BlbmVkanBhcmFtZXRlcnOha2luZ3JlZGllbnRzgaJjdXJseC1zZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmluZ3JlZGllbnQudjNkaGFzaFggmybn+DK7bDlC0J8QZLVKRSujVI+5pyqWn87e2b10JwakZmFjdGlvbngdY29tLmFudGhyb3BpYy5jbGF1ZGUucHJvdmlkZWRqcGFyYW1ldGVyc6F4H2NvbS5hbnRocm9waWMub3JpZ2luLWNvbmZpZGVuY2VndW5rbm93bmtkZXNjcmlwdGlvbnhmQ2xhdWRlIHByb3ZpZGVkIHRoaXMgZmlsZSBhdCB0aGUgcmVxdWVzdCBvZiBhIHVzZXIgYW5kIG1heSBoYXZlIGNyZWF0ZWQgb3IgbW9kaWZpZWQgdGhlIGZpbGUgY29udGVudHMubXNvZnR3YXJlQWdlbnShZG5hbWVmQ2xhdWRlcmFsbEFjdGlvbnNJbmNsdWRlZPUAAADIanVtYgAAAEBqdW1kY2JvcgARABCAAACqADibcRNjMnBhLmhhc2guZGF0YQAAAAAYYzJzaFp6NZ1tbM4mZ0uN4GIcPPgAAACAY2JvcqVjYWxnZnNoYTI1NmNwYWRNAAAAAAAAAAAAAAAAAGRoYXNoWCAHcrPK1a9IyfSWHp9RG8bAUWA9Jww16j6t/b77bFcVU2RuYW1lbmp1bWJmIG1hbmlmZXN0amV4Y2x1c2lvbnOBomVzdGFydBiaZmxlbmd0aBkeBAAAAj5qdW1iAAAAJ2p1bWRjMmNsABEAEIAAAKoAOJtxA2MycGEuY2xhaW0udjIAAAACD2Nib3KlY2FsZ2ZzaGEyNTZpc2lnbmF0dXJleE1zZWxmI2p1bWJmPS9jMnBhL3VybjpjMnBhOjIxMmMxOWEyLWYyZmMtNGRjYS04MGIzLTFlYjc3MmQ4MGZjYy9jMnBhLnNpZ25hdHVyZWppbnN0YW5jZUlEeCx4bXA6aWlkOjM3ZmQ0MjJjLTczNjItNDFhMS04ZTkxLWUwODkzNmI5OWNlZnJjcmVhdGVkX2Fzc2VydGlvbnODomN1cmx4LXNlbGYjanVtYmY9YzJwYS5hc3NlcnRpb25zL2MycGEuaW5ncmVkaWVudC52M2RoYXNoWCCbJuf4MrtsOULQnxBktUpFK6NUj7mnKpafzt7ZvXQnBqJjdXJseCpzZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmFjdGlvbnMudjJkaGFzaFggy/7D2PvS/oB2rz6h0g3XWg+Wfd3eg5kR1qFmym0OvOuiY3VybHgpc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5oYXNoLmRhdGFkaGFzaFggep/9pKv/GDLJqSakfdQMH5HWgHI8oDUFbK8rihb2tdF0Y2xhaW1fZ2VuZXJhdG9yX2luZm+jZG5hbWVvQW50aHJvcGljIEZpbGVzZ3ZlcnNpb25lMS4wLjBrc3BlY1ZlcnNpb25lMi40LjAAABA4anVtYgAAAChqdW1kYzJjcwARABCAAACqADibcQNjMnBhLnNpZ25hdHVyZQAAABAIY2JvctKEWQISogEmGCFZAgowggIGMIIBjaADAgECAhRA5aAK7sI50L64g/oGQgU9Z1UTADAKBggqhkjOPQQDAzBJMRcwFQYDVQQKEw5BbnRocm9waWMsIFBCQzEuMCwGA1UEAxMlQW50aHJvcGljIENvbnRlbnQgQ3JlZGVudGlhbHMgUm9vdCBDQTAeFw0yNjA4MDcxODQzNTZaFw0yODA4MDYxOTQzNTZaMEQxFzAVBgNVBAoTDkFudGhyb3BpYywgUEJDMSkwJwYDVQQDEyBBbnRocm9waWMgQ2xhdWRlIENvbnRlbnQgU2lnbmluZzBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABJh6CmvLUBgFFNU0vUKlOVtE6djd17L5SuwX0LemFisBM3dkd/3cyjxFA3Qo5S46fX0/ihY0VZ7mfb9KF703t5OjWDBWMA4GA1UdDwEB/wQEAwIHgDAVBgNVHSUEDjAMBgorBgEEAYPoXgIBMAwGA1UdEwEB/wQCMAAwHwYDVR0jBBgwFoAUzlHiBIFOZFsj+OPEz5o+nMHXXMIwCgYIKoZIzj0EAwMDZwAwZAIwMXMdFJ4BetLLVY7ORuE9noqbbAZOZn/aArXyTwFAZfKrPzxF2vPoJNf1+UCdg1XGAjBwX1zd9WGqYkqmL5SFqw1QySjr1zJfpJM9+1rdDwSPLMOPOjKuiXjoU/pUUeG9RwmhY3BhZFkNngAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPZYQJtyPFYy2p8rvZYFg4UZa4T+pW7YlGzIuu9eHGUbDKo0gegK+o8EYe4GzCQt4LYLFXBnv/ad/mNHVYGcwjP+HoI=</c2pa:manifest></metadata><defs><filter id=\"sh\" x=\"-10%\" y=\"-10%\" width=\"120%\" height=\"125%\"><feDropShadow dx=\"0\" dy=\"9.22\" stdDeviation=\"10.24\" flood-color=\"#3A2A1A\" flood-opacity=\".26\"/></filter><clipPath id=\"t\"><rect x=\"100.352\" y=\"100.352\" width=\"823.296\" height=\"823.296\" rx=\"184.17\"/></clipPath></defs><rect x=\"100.352\" y=\"100.352\" width=\"823.296\" height=\"823.296\" rx=\"184.17\" fill=\"#FDF4ED\" filter=\"url(#sh)\"/><g clip-path=\"url(#t)\"><g transform=\"translate(100.352 100.352) scale(1.586312) translate(-2 -2)\"><circle cx=\"460.6\" cy=\"-100.2\" r=\"238.5\" fill=\"#FEC503\"/><circle cx=\"18.4\" cy=\"645\" r=\"246.4\" fill=\"#187DFE\"/><path d=\"M 337 104 L 384 104 C 410.51 104 432 125.49 432 152 L 432 155 C 432 181.51 410.51 203 384 203 L 318 203 C 307 203 300 205 295 209 C 297 201 297 192 296 184 C 292 176 289 166 289 152 C 289 125.49 310.49 104 337 104 Z\" fill=\"none\" stroke=\"#FDF4ED\" stroke-width=\"22\" stroke-linejoin=\"round\"/><path d=\"M 340 222 L 389 222 C 417.17 222 440 244.83 440 273 C 440 301.17 417.17 324 389 324 L 340 324 C 318.42 323.96 299.19 310.35 292 290 C 286 283 279 280 270 279.5 L 270 267.5 C 279 267 286 263 292 256 C 299.19 235.65 318.42 222.04 340 222 Z\" fill=\"none\" stroke=\"#FDF4ED\" stroke-width=\"22\" stroke-linejoin=\"round\"/><path d=\"M 340 343 L 391 343 C 418.06 343 440 364.94 440 392 C 440 419.06 418.06 441 391 441 L 318 441 C 307 441 300 444 294 451 C 296 442 296 432 295 418 C 292 410 291 401 291 392 C 291 364.94 312.94 343 340 343 Z\" fill=\"none\" stroke=\"#FDF4ED\" stroke-width=\"22\" stroke-linejoin=\"round\"/><path d=\"M 186 267 C 232 267 238 159 292 159\" fill=\"none\" stroke=\"#212120\" stroke-width=\"12\"/><path d=\"M 186 273.5 L 274 273.5\" fill=\"none\" stroke=\"#212120\" stroke-width=\"12\"/><path d=\"M 186 280 C 232 280 240 391 294 391\" fill=\"none\" stroke=\"#212120\" stroke-width=\"12\"/><rect x=\"102\" y=\"177\" width=\"86\" height=\"207\" fill=\"#212120\"/><path d=\"M 337 104 L 384 104 C 410.51 104 432 125.49 432 152 L 432 155 C 432 181.51 410.51 203 384 203 L 318 203 C 307 203 300 205 295 209 C 297 201 297 192 296 184 C 292 176 289 166 289 152 C 289 125.49 310.49 104 337 104 Z\" fill=\"#FEC503\"/><path d=\"M 340 222 L 389 222 C 417.17 222 440 244.83 440 273 C 440 301.17 417.17 324 389 324 L 340 324 C 318.42 323.96 299.19 310.35 292 290 C 286 283 279 280 270 279.5 L 270 267.5 C 279 267 286 263 292 256 C 299.19 235.65 318.42 222.04 340 222 Z\" fill=\"#187DFE\"/><path d=\"M 340 343 L 391 343 C 418.06 343 440 364.94 440 392 C 440 419.06 418.06 441 391 441 L 318 441 C 307 441 300 444 294 451 C 296 442 296 432 295 418 C 292 410 291 401 291 392 C 291 364.94 312.94 343 340 343 Z\" fill=\"#FE453A\"/><circle cx=\"333.0\" cy=\"152.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"361.0\" cy=\"152.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"389.0\" cy=\"152.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"339.0\" cy=\"273.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"367.0\" cy=\"273.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"395.0\" cy=\"273.5\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"337.0\" cy=\"392.0\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"365.0\" cy=\"392.0\" r=\"8\" fill=\"#FFFFFF\"/><circle cx=\"393.0\" cy=\"392.0\" r=\"8\" fill=\"#FFFFFF\"/></g></g><rect x=\"102.4\" y=\"102.4\" width=\"819.2\" height=\"819.2\" rx=\"184.17\" fill=\"none\" stroke=\"#000\" stroke-opacity=\".06\" stroke-width=\"3.07\"/></svg>")
});

type ChatStatus = 'Pendiente' | 'En curso' | 'En espera' | 'Terminado';
interface Topic { id: string; parent: string; title: string; color: string }
interface Chat { id: string; topic: string; title: string; url: string; status: ChatStatus; updated: number }
interface MapState { topics: Topic[]; chats: Chat[] }
const colors = ['#187DFE', '#35965b', '#c48e00', '#8b58ad', '#FE453A'];
const statuses: ChatStatus[] = ['Pendiente', 'En curso', 'En espera', 'Terminado'];
const storageKey = 'hashcod:kikumap:v1';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
function button(text: string, action: () => void) {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function safeLink(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* invalid input */ }
}
function select(values: string[], value: string, label: string) {
  const field = element('select');
  field.setAttribute('aria-label', label);
  for (const item of values) field.add(new Option(item, item));
  field.value = value;
  return field;
}

class KikumapPanel extends Widget {
  private data: MapState = { topics: [], chats: [] };
  private selected = '';
  private query = '';
  private filter = '';
  private running = element('span');
  private waiting = element('span');
  private pinned = element('div', '', 'kiku-pinned');
  private map = element('div', '', 'kiku-map');
  private timeline = element('div', '', 'kiku-timeline-items');
  private status = element('span');
  private dialog = element('dialog', '', 'kiku-dialog');

  constructor() {
    super();
    this.addClass('kiku-panel');
    this.status.setAttribute('role', 'status');
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) this.data = JSON.parse(stored) as MapState;
    } catch { this.status.textContent = 'No se pudo leer el mapa guardado.'; }

    const search = element('input');
    search.type = 'search';
    search.placeholder = 'Buscar conversaciones o temas';
    search.setAttribute('aria-label', search.placeholder);
    search.addEventListener('input', () => {
      this.query = search.value.trim().toLocaleLowerCase();
      this.render();
    });
    const header = element('header', '', 'kiku-top');
    const mark = element('span');
    icon.element({ container: mark, width: '26px', height: '26px' });
    header.append(mark, element('strong', 'KIKUmap'), this.running, this.waiting,
      this.status, button('Exportar JSON', () => this.exportMap()));

    const sidebar = element('aside', '', 'kiku-side');
    const tags = element('div', '', 'kiku-tags');
    for (const item of ['Todos', ...statuses]) {
      const control = button(item, () => {
        this.filter = item === 'Todos' ? '' : item;
        Array.from(tags.children).forEach(node => node.setAttribute('aria-pressed', String(node === control)));
        this.render();
      });
      control.setAttribute('aria-pressed', String(item === 'Todos'));
      tags.append(control);
    }
    sidebar.append(element('strong', 'Fijadas'), button('+ Conversación', () => this.editChat()),
      search, this.pinned, element('strong', 'Etiquetas'), tags);
    const canvas = element('main', '', 'kiku-canvas');
    const toolbar = element('div', '', 'kiku-toolbar');
    toolbar.append(button('+ Tema', () => this.editTopic()), button('+ Subtema', () => {
      const topic = this.data.topics.find(item => item.id === this.selected);
      if (topic) this.editTopic(undefined, topic.id);
      else this.status.textContent = 'Selecciona primero un tema.';
    }));
    canvas.append(toolbar, this.map);
    const main = element('div', '', 'kiku-body');
    main.append(sidebar, canvas);
    const timeline = element('section', '', 'kiku-timeline');
    timeline.append(element('strong', 'Cronología'), this.timeline);
    this.node.append(header, main, timeline, this.dialog);
    this.render();
  }

  private change() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(this.data));
      this.status.textContent = 'Guardado en este navegador';
    } catch { this.status.textContent = 'El navegador no pudo guardar el mapa.'; }
    this.render();
  }
  private matches(text: string) { return text.toLocaleLowerCase().includes(this.query); }
  private matchesChat(chat: Chat) { return this.matches(chat.title) && (!this.filter || chat.status === this.filter); }

  private chatNode(chat: Chat) {
    const item = button(chat.title, () => this.editChat(chat));
    item.className = 'kiku-chat';
    item.title = chat.status + ' · ' + chat.title;
    item.dataset.status = chat.status;
    const provider = new URL(chat.url).hostname;
    const kind = /(^|\.)claude\.ai$/.test(provider) ? 'Claude' : /(^|\.)(chatgpt\.com|openai\.com)$/.test(provider) ? 'GPT' : 'Web';
    item.prepend(element('small', kind));
    item.draggable = true;
    item.addEventListener('dragstart', event => {
      event.dataTransfer?.setData('application/x-kikumap-chat', chat.id);
    });
    return item;
  }

  private allowDrop(node: HTMLElement, topic: string) {
    node.addEventListener('dragover', event => {
      if (event.dataTransfer?.types.includes('application/x-kikumap-chat')) event.preventDefault();
    });
    node.addEventListener('drop', event => {
      const id = event.dataTransfer?.getData('application/x-kikumap-chat');
      const chat = this.data.chats.find(item => item.id === id);
      if (!chat) return;
      event.preventDefault();
      event.stopPropagation();
      chat.topic = topic;
      chat.updated = Date.now();
      this.change();
    });
  }

  private render() {
    this.running.textContent = this.data.chats.filter(chat => chat.status === 'En curso').length + ' En curso';
    this.waiting.textContent = this.data.chats.filter(chat => chat.status === 'En espera').length + ' En espera';
    const chats = this.data.chats.filter(chat => this.matchesChat(chat));
    this.pinned.replaceChildren(...chats.map(chat => this.chatNode(chat)));
    if (!chats.length) this.pinned.append(element('p', 'Sin conversaciones'));
    const roots = this.data.topics.filter(topic => !topic.parent);
    const left = element('div', '', 'kiku-branches kiku-left');
    const right = element('div', '', 'kiku-branches');
    roots.forEach((topic, index) => {
      const branch = this.branch(topic);
      if (branch) (index % 2 ? left : right).append(branch);
    });
    const root = element('div', '', 'kiku-root');
    root.append(element('span', '', 'kiku-hub'));
    for (const chat of chats.filter(item => !item.topic)) root.append(this.chatNode(chat));
    this.allowDrop(root, '');
    this.map.replaceChildren(left, root, right);
    if (!roots.length && !this.data.chats.length) root.append(element('p', 'Añade un tema para empezar.'));
    const recent = [...chats].sort((a, b) => b.updated - a.updated).slice(0, 12);
    this.timeline.replaceChildren(...recent.map(chat => {
      const item = this.chatNode(chat);
      item.append(element('time', new Date(chat.updated).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })));
      return item;
    }));
    if (!recent.length) this.timeline.append(element('span', 'Sin actividad'));
  }

  private branch(topic: Topic): HTMLElement | undefined {
    const children: HTMLElement[] = [];
    for (const item of this.data.topics.filter(child => child.parent === topic.id)) {
      const branch = this.branch(item);
      if (branch) children.push(branch);
    }
    const chats = this.data.chats.filter(chat => chat.topic === topic.id && this.matchesChat(chat));
    if (!this.matches(topic.title) && !children.length && !chats.length) return;
    const branch = element('div', '', 'kiku-branch');
    branch.style.setProperty('--branch-color', topic.color);
    const node = button(topic.title, () => {
      this.selected = topic.id;
      this.render();
    });
    node.className = 'kiku-topic';
    node.setAttribute('aria-pressed', String(this.selected === topic.id));
    const edit = button('⋯', () => this.editTopic(topic));
    edit.setAttribute('aria-label', 'Editar ' + topic.title);
    const head = element('div', '', 'kiku-branch-head');
    head.append(node, edit);
    this.allowDrop(head, topic.id);
    const list = element('div', '', 'kiku-children');
    list.append(...children, ...chats.map(chat => this.chatNode(chat)));
    branch.append(head, list);
    return branch;
  }

  private form(title: string, fields: HTMLElement[], save: () => boolean, actions: HTMLElement[] = []) {
    const form = element('form');
    const error = element('p');
    error.setAttribute('role', 'alert');
    const submit = element('button', 'Guardar');
    submit.type = 'submit';
    const buttons = element('div', '', 'kiku-form-actions');
    buttons.append(...actions, button('Cancelar', () => this.dialog.close()), submit);
    form.append(element('h2', title), ...fields, error, buttons);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (save()) { this.dialog.close(); this.change(); }
      else error.textContent = 'Completa el nombre y usa un enlace HTTPS válido cuando corresponda.';
    });
    this.dialog.replaceChildren(form);
    this.dialog.showModal();
  }

  private editTopic(topic?: Topic, parent = '') {
    const title = element('input');
    title.placeholder = 'Nombre del tema';
    title.setAttribute('aria-label', title.placeholder);
    title.value = topic?.title ?? '';
    title.maxLength = 100;
    const theme = select(colors, topic?.color ?? colors[this.data.topics.length % colors.length], 'Color del tema');
    Array.from(theme.options).forEach((option, index) => { option.text = ['Azul', 'Verde', 'Amarillo', 'Violeta', 'Rojo'][index]; });
    const actions = topic ? [button('Eliminar', () => {
      this.data.chats.filter(chat => chat.topic === topic.id).forEach(chat => { chat.topic = topic.parent; });
      this.data.topics.filter(child => child.parent === topic.id).forEach(child => { child.parent = topic.parent; });
      this.data.topics = this.data.topics.filter(item => item.id !== topic.id);
      this.selected = '';
      this.dialog.close();
      this.change();
    })] : [];
    this.form(topic ? 'Editar tema' : 'Nuevo tema', [title, theme], () => {
      if (!title.value.trim()) return false;
      const data = topic ?? { id: crypto.randomUUID(), parent, title: '', color: '' };
      data.title = title.value.trim();
      data.color = theme.value;
      if (!topic) this.data.topics.push(data);
      this.selected = data.id;
      return true;
    }, actions);
  }

  private editChat(chat?: Chat) {
    const title = element('input');
    title.setAttribute('aria-label', 'Título');
    title.placeholder = 'Título';
    title.maxLength = 160;
    title.value = chat?.title ?? '';
    const url = element('input');
    url.type = 'url';
    url.setAttribute('aria-label', 'Enlace HTTPS');
    url.placeholder = 'https://…';
    url.value = chat?.url ?? '';
    const status = select(statuses, chat?.status ?? statuses[0], 'Estado');
    const topics = select(['', ...this.data.topics.map(topic => topic.id)], chat?.topic ?? this.selected, 'Tema');
    Array.from(topics.options).forEach((option, index) => { option.text = index ? this.data.topics[index - 1].title : 'Sin tema'; });
    const actions: HTMLElement[] = [];
    const href = chat && safeLink(chat.url);
    if (href) {
      const link = element('a', 'Abrir conversación');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      actions.push(link);
    }
    if (chat) actions.push(button('Eliminar', () => {
      this.data.chats = this.data.chats.filter(item => item.id !== chat.id);
      this.dialog.close();
      this.change();
    }));
    this.form(chat ? 'Editar conversación' : 'Nueva conversación', [title, url, topics, status], () => {
      const href = safeLink(url.value);
      if (!title.value.trim() || !href) return false;
      const item = { id: chat?.id ?? crypto.randomUUID(), title: title.value.trim(), url: href,
        topic: topics.value, status: status.value as ChatStatus, updated: Date.now() };
      if (chat) Object.assign(chat, item);
      else this.data.chats.push(item);
      return true;
    }, actions);
  }

  private exportMap() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.data, null, 2)], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = 'kikumap.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function addKikumap(app: JupyterFrontEnd): string {
  const command = 'hashcod-formats:kikumap';
  let area: MainAreaWidget<KikumapPanel> | undefined;
  app.commands.addCommand(command, {
    label: 'KIKUmap',
    caption: 'Mapa de conversaciones de Claude y ChatGPT',
    icon,
    execute: () => {
      if (!area || area.isDisposed) {
        area = new MainAreaWidget({ content: new KikumapPanel() });
        area.id = 'hashcod-kikumap';
        area.title.label = 'KIKUmap';
        area.title.icon = icon;
        area.title.closable = true;
      }
      if (!area.isAttached) app.shell.add(area, 'main');
      app.shell.activateById(area.id);
      return area;
    }
  });
  return command;
}
