// Before the engine runs a «:s» that would replace many matches (setting substitutePreviewThreshold), show what changes and ask.
// The Ex line is the engine's own prompt (.cm-vim-panel); on Enter we read it, count with the same JavaScript regexps the engine
// uses («pcre» is on), and either let it through or hold it for confirmation and then hand it to Vim.handleEx. «c» (confirm each)
// already asks match by match, so it is never held.
import { Dialog, showDialog } from '@jupyterlab/apputils';
import { EditorView } from '@codemirror/view';
import { Vim, getCM } from '@replit/codemirror-vim';
import { Widget } from '@lumino/widgets';
import { parseSubstitute, preview } from '../core/searchController';
import { h } from '../ui/dom';

export function setupSubstitutePreview(threshold: () => number): void {
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const input = e.target as HTMLElement | null;
    if (!(input instanceof HTMLInputElement)) return;
    const panel = input.closest('.cm-vim-panel');
    if (!panel || !(panel.textContent ?? '').trimStart().startsWith(':')) return;
    const root = panel.closest('.cm-editor') as HTMLElement | null;
    const view = root ? EditorView.findFromDOM(root) : null;
    const cm = view ? getCM(view) : null;
    if (!view || !cm) return;
    const cursor = (cm as unknown as { getCursor(): { line: number } }).getCursor();
    const sub = parseSubstitute(input.value, cursor.line + 1, view.state.doc.lines);
    if (!sub || sub.flags.includes('c')) return;
    const p = preview(view.state.doc.toString(), sub, false);
    if (p.error || p.matches < threshold()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const command = input.value;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); // close the Ex line
    const body = h('div', { class: 'vms-preview' },
      h('p', null, `:${command} reemplazará `, h('strong', null, `${p.matches} coincidencias`), ` en las líneas ${sub.from}–${sub.to}.`),
      h('div', { class: 'vms-preview__lines' }, ...p.lines.map(l => h('div', { class: 'vms-preview__line' },
        h('span', { class: 'vms-preview__n' }, String(l.line)), h('del', null, l.before), h('ins', null, l.after)))),
      p.lines.length < p.matches ? h('p', { class: 'vms-muted' }, `Se muestran las primeras ${p.lines.length} líneas cambiadas.`) : null,
      h('p', { class: 'vms-muted' }, 'Puedes deshacerlo con u. Para confirmar una a una usa el indicador c: :%s/…/…/gc'));
    void showDialog({ title: 'Sustituir', body: new Widget({ node: body }), buttons: [Dialog.cancelButton({ label: 'Cancelar' }), Dialog.okButton({ label: `Reemplazar ${p.matches}` })] })
      .then(r => { if (r.button.accept) { view.focus(); Vim.handleEx(cm as never, command); } else view.focus(); });
  }, true);
}
