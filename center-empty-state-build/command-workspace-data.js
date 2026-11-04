import { parseHashcodCommand } from './hashcod-command-language.js';
import { CONDAT_LANGUAGES } from './condat-language.js';

export function describeWorkspace(panes) {
  return panes.slice(0, 100).map(pane => ({
    id: pane.id, label: CONDAT_LANGUAGES.find(item => item.id === pane.id)?.label || pane.label, filename: pane.filename,
    ready: pane.ready !== false,
    characters: pane.code.length, lines: pane.code.split('\n').length,
    modified: pane.code !== pane.originalCode,
    importable: CONDAT_LANGUAGES.some(item => item.id === pane.id),
    execution: pane.id === 'carbon' ? 'editor-only' : pane.id === 'python' ? 'browser-python-or-local' : 'local-command',
  }));
}

export function describeDraft(source, language = '', languages = {}) {
  try {
    const ast = parseHashcodCommand(source);
    const items = ast.id === 'stnet' ? ast.args.items : ast.id === 'import' ? [ast.args] : [];
    const destinations = items.map((item, index) => {
      const selected = (ast.id === 'import' ? language : languages[index]) || item.language;
      return { fragment: index + 1, language: selected || null, candidates: item.candidates, characters: item.code.length,
        ready: Boolean(selected && item.candidates.some(candidate => candidate.id === selected)) };
    });
    return { valid: true, command: ast.id, ready: destinations.every(item => item.ready) && new Set(destinations.map(item => item.language)).size === destinations.length,
      destinations, ...(ast.id === 'import' || ast.id === 'stnet' ? { executesSource: false } : {}) };
  } catch (error) { return { valid: false, ready: false, error: String(error.message).slice(0, 300), destinations: [] }; }
}

export function readWorkspaceBlock(pane, offset = 0, limit = 6000) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 20000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 12000 || offset > pane.code.length) throw new Error('invalid_chunk');
  const end = Math.min(pane.code.length, offset + limit);
  return { code: pane.code.slice(offset, end), offset, nextOffset: end < pane.code.length ? end : null, total: pane.code.length, truncated: end < pane.code.length };
}
