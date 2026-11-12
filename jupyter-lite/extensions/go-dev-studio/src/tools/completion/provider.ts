// Smart Completion inside the editor: a JupyterLab completion provider for .go files whose candidates come from the engine's
// go/types analysis (engine/internal/complete). Snippet fields become their default text; postfix templates and automatic
// imports, which touch text outside the completed word, are applied right after JupyterLab inserts the item (manager.selected).
import type { ICompletionContext, ICompletionProvider, CompletionHandler, ICompletionProviderManager } from '@jupyterlab/completer';
import type { IDocumentWidget } from '@jupyterlab/docregistry';
import { current } from '../../shared/settings';
import type { CompletionItem, CompletionResult } from '../../shared/types';
import { analysisRequest, byteToIndex, indexToByte, type ToolContext } from '../../shared/workspace';
import { logDiagnostic } from '../../shared/notifications';

interface Pending { kind: 'postfix' | 'extra'; item: CompletionItem; text: string; path: string; }

/** ${1:name} → name, $0 → nothing. */
export function plainSnippet(s: string): string { return s.replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\{\d+\}|\$\d+/g, ''); }

export class GoCompletionProvider implements ICompletionProvider {
  readonly identifier = 'godev:go';
  readonly rank = 900;
  readonly renderer = null;
  private pending = new Map<string, Pending>();

  constructor(private ctx: ToolContext, manager: ICompletionProviderManager) {
    manager.selected.connect((_, sel) => { void this.afterInsert(sel.insertText); });
  }

  async isApplicable(context: ICompletionContext): Promise<boolean> {
    const w = context.widget as IDocumentWidget | undefined;
    return !!context.editor && !!w?.context?.path?.endsWith('.go');
  }

  async fetch(request: CompletionHandler.IRequest, context: ICompletionContext): Promise<CompletionHandler.ICompletionItemsReply> {
    const path = (context.widget as IDocumentWidget).context.path;
    const text = request.text;
    const req = await analysisRequest(this.ctx, path);
    req.files[path] = text;
    let res: CompletionResult;
    try {
      res = await this.ctx.analysis.call<CompletionResult>('complete', { ...req, offset: indexToByte(text, request.offset), limit: current.maxCompletionItems });
    } catch (e) {
      logDiagnostic('Smart Completion', (e as Error).message, e);
      return { start: request.offset, end: request.offset, items: [] };
    }
    this.pending.clear();
    let start = request.offset;
    const items: CompletionHandler.ICompletionItem[] = [];
    for (const it of res.items) {
      let insert = it.snippet ? plainSnippet(it.insert) : it.insert;
      const from = byteToIndex(text, it.from);
      if (it.kind === 'postfix') {
        // inserted as its label (".nn" → "nn" after the dot), then rewritten from the expression's start
        insert = it.label.slice(1);
        this.pending.set(insert, { kind: 'postfix', item: it, text, path });
      } else {
        start = from;
        if (it.extra?.length) this.pending.set(insert, { kind: 'extra', item: it, text, path });
      }
      items.push({
        label: it.label + (it.fits ? '  ✓' : ''),
        insertText: insert,
        type: it.kind,
        documentation: [it.detail, it.doc].filter(Boolean).join('\n\n') || undefined,
      });
    }
    return { start, end: request.offset, items };
  }

  private async afterInsert(insertText: string): Promise<void> {
    const p = this.pending.get(insertText);
    this.pending.clear();
    if (!p) return;
    const w = this.ctx.docManager.findWidget(p.path) as IDocumentWidget | undefined;
    const shared = (w?.context.model as unknown as { sharedModel: { getSource(): string; updateSource(s: number, e: number, v: string): void } } | undefined)?.sharedModel;
    const editor = this.ctx.editors.currentWidget?.content.editor;
    if (!shared || !editor) return;
    const now = shared.getSource();
    if (p.kind === 'postfix') {
      const exprStart = byteToIndex(p.text, p.item.from);
      const cursor = editor.getOffsetAt(editor.getCursorPosition());
      const expected = p.text.slice(exprStart, byteToIndex(p.text, p.item.to)).replace(/\.[^.]*$/, '.') + insertText;
      if (now.slice(exprStart, cursor) !== expected) return;
      const body = plainSnippet(p.item.insert);
      const lineStart = now.lastIndexOf('\n', exprStart - 1) + 1;
      const indent = /^[\t ]*/.exec(now.slice(lineStart))![0];
      shared.updateSource(exprStart, cursor, body.replace(/\n/g, '\n' + indent));
    }
    // extra edits (imports) are before the cursor: apply from the end so offsets stay valid
    const edits = [...(p.item.extra ?? [])].sort((a, b) => b.start - a.start);
    for (const e of edits) {
      const s = byteToIndex(p.text, e.start), en = byteToIndex(p.text, e.end);
      if (now.slice(s, en) === p.text.slice(s, en)) shared.updateSource(s, en, e.new);
    }
  }
}
