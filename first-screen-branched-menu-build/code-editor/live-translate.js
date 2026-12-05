// «Traducir al inglés mientras escribes» (barra de Markdown del MCSI skill-creation): con el botón encendido, cada línea que la
// persona escribe pasa al inglés cuando la termina (Enter, o el cursor se va a otra línea, o el editor pierde el foco). Nunca se
// reescribe la línea donde está el cursor, ni una que cambió mientras se traducía. También traduce el texto de los componentes
// (título, descripción y comentarios de Trace, etiquetas de diagramas; ver translate-md.mjs), nunca su código ni sus datos. Cada traducción es un paso propio del historial:
// Ctrl+Z devuelve el español de esa línea. Solo cuenta lo escrito con el botón encendido (no se traduce el documento de golpe).
// Dos ayudas más: si la frase termina en . ! ? … : ; y el cursor se queda al final sin escribir (IDLE_MS), esa línea también pasa
// al inglés (el cursor sigue al final); y Alt+Enter traduce ya la línea del cursor o las líneas seleccionadas, también las que se
// escribieron antes de encender el botón.
import { ViewPlugin, EditorView, keymap } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { lineKinds, translateMarkdownLine } from './translate-md.mjs';

const IDLE_MS = 2000;
const FINISHED = /\S[.!?…:;]["'»”)\]*_`]*$/; // frase terminada (con su comilla, paréntesis o marca de cierre)

export function liveTranslate({ translateHtml, onBusy, onError, isProgrammatic, idleMs = IDLE_MS }) {
  const plugin = ViewPlugin.fromClass(class {
    constructor(view) { this.view = view; this.dirty = []; this.queue = []; this.running = false; this.dead = false; this.idle = 0; }

    update(u) {
      if (u.docChanged) {
        if (u.transactions.some(tr => isProgrammatic(tr))) { this.dirty = []; this.queue = []; return; } // otro archivo
        this.dirty = this.dirty.map(p => u.changes.mapPos(p, 1));
        this.queue.forEach(q => { q.pos = u.changes.mapPos(q.pos, 1); });
        const byUser = u.transactions.some(tr => (tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('move')) && !tr.isUserEvent('input.translate'));
        if (byUser) u.changes.iterChangedRanges((fA, tA, fB, tB) => {
          const doc = u.state.doc, first = doc.lineAt(Math.min(fB, doc.length)).number, last = doc.lineAt(Math.min(tB, doc.length)).number;
          for (let n = first; n <= last; n++) this.dirty.push(doc.line(n).from);
        });
        this.dirty = [...new Set(this.dirty.map(p => u.state.doc.lineAt(Math.min(p, u.state.doc.length)).from))];
        if (byUser) { clearTimeout(this.idle); this.idle = setTimeout(() => this.idleCheck(), idleMs); }
      }
      // Sin el foco (p. ej. editando un Trace o un diagrama en su ventanita) solo se apuntan las líneas: traducir ahí pisaría lo que
      // la ventanita escribe. Se traducen al volver al editor.
      if ((u.docChanged || u.selectionSet) && this.view.hasFocus) this.flush(false);
    }

    /** Manda a traducir las líneas tocadas que ya no tienen el cursor (o todas, al perder el foco). */
    flush(all) {
      const { state } = this.view, cur = state.doc.lineAt(state.selection.main.head).number;
      const keep = [];
      for (const pos of this.dirty) {
        const line = state.doc.lineAt(Math.min(pos, state.doc.length));
        if (!all && line.number === cur) { keep.push(pos); continue; }
        if (!this.queue.some(q => state.doc.lineAt(Math.min(q.pos, state.doc.length)).number === line.number)) this.queue.push({ pos: line.from, text: line.text });
      }
      this.dirty = keep;
      this.run();
    }

    /** Tras la pausa: la línea del cursor, si está tocada, terminada en puntuación y con el cursor al final, se traduce ya. */
    idleCheck() {
      const { state } = this.view, sel = state.selection.main;
      if (this.dead || !this.view.hasFocus || this.view.composing || !sel.empty) return;
      const line = state.doc.lineAt(sel.head);
      if (sel.head !== line.to || !FINISHED.test(line.text) || !this.dirty.includes(line.from)) return;
      this.dirty = this.dirty.filter(p => p !== line.from);
      this.enqueue(line, 'end');
    }

    /** Alt+Enter: la línea del cursor o las de la selección, ahora (aunque no estén tocadas ni terminadas). */
    now() {
      const { state } = this.view, nums = new Set();
      for (const r of state.selection.ranges) {
        const a = state.doc.lineAt(r.from).number, b = state.doc.lineAt(r.to).number;
        for (let n = a; n <= b; n++) nums.add(n);
      }
      for (const n of nums) {
        const line = state.doc.line(n);
        this.dirty = this.dirty.filter(p => p !== line.from);
        this.enqueue(line, 'now');
      }
      if (!nums.size) return;
      this.run();
    }

    enqueue(line, force) {
      const doc = this.view.state.doc;
      this.queue = this.queue.filter(q => q.pos > doc.length || doc.lineAt(q.pos).number !== line.number);
      this.queue.push({ pos: line.from, text: line.text, force });
      if (force === 'end') this.run();
    }

    async run() {
      if (this.running || this.dead) return;
      this.running = true;
      onBusy?.(true);
      try {
        while (this.queue.length && !this.dead) {
          const job = this.queue.shift();
          const doc = this.view.state.doc;
          if (job.pos > doc.length) continue;
          const line = doc.lineAt(job.pos);
          if (line.text !== job.text) continue; // cambió mientras esperaba: se traducirá cuando la dejen otra vez
          const kind = lineKinds(doc.toString())[line.number - 1];
          let next;
          try { next = await translateMarkdownLine(job.text, kind, translateHtml); }
          catch (err) { onError?.(err); continue; }
          if (!next || this.dead) continue;
          // al volver del motor: la línea sigue igual y el cursor no está en ella
          const now = this.view.state, at = job.pos <= now.doc.length ? now.doc.lineAt(job.pos) : null;
          if (!at || at.text !== job.text) continue;
          const head = now.selection.main.head, here = now.doc.lineAt(head).number === at.number && this.view.hasFocus;
          // en la línea del cursor solo si se pidió (pausa con el cursor aún al final, o Alt+Enter); el cursor acaba al final
          if (here && !(job.force === 'now' || (job.force === 'end' && head === at.to && now.selection.main.empty))) { this.dirty.push(at.from); continue; }
          const selection = here && now.selection.ranges.length === 1 && now.selection.main.empty ? { anchor: at.from + next.length } : undefined;
          this.view.dispatch({ changes: { from: at.from, to: at.to, insert: next }, selection, userEvent: 'input.translate', annotations: isolateHistory.of('full'), scrollIntoView: !!selection });
        }
      } finally {
        this.running = false;
        onBusy?.(false);
      }
    }

    destroy() { this.dead = true; clearTimeout(this.idle); this.queue = []; this.dirty = []; }
  }, {
    eventHandlers: {
      blur() { this.flush(true); },
      focus() { this.flush(false); },
    },
  });
  const now = view => { const p = view.plugin(plugin); if (!p) return false; p.now(); return true; };
  return [plugin, Prec.high(keymap.of([{ key: 'Alt-Enter', preventDefault: true, run: now }]))];
}

/** Marca visual del editor mientras el traductor está encendido (una franja fina en el canal de números). */
export const liveTranslateTheme = EditorView.theme({ '.cm-gutters': { boxShadow: 'inset -2px 0 0 rgba(37, 99, 235, .35)' } });
