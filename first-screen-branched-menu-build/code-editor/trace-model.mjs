// Trace documents are annotations on the open file, never executable code.
export const TRACE_LIMIT = 40;
export const TRACE_CODE_LIMIT = 16000;
export const TRACE_LANGS = ['text','typescript','javascript','python','bash','json','html','css','sql','c','cpp','java','rust','go','php','yaml','markdown','diff'];
export const TRACE_KINDS = ['edit','search','terminal'];
export const TRACE_STATUS = ['normal','running','success','error'];
const string = (v, max) => typeof v === 'string' ? v.slice(0,max) : '';
export function newTraceBlock(id) {
  return { id, title: '', description: '', code: '', language: 'typescript', kind: 'edit', status: 'normal', diff: false, open: true };
}
export function normalizeTrace(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0,TRACE_LIMIT).flatMap((b,i) => {
    if (!b || typeof b !== 'object') return [];
    let id = string(b.id,80) || 'block-'+i;
    while (seen.has(id)) id += '-'+i;
    seen.add(id);
    return [{ id, title: string(b.title,240), description: string(b.description,4000), code: string(b.code,TRACE_CODE_LIMIT),
      language: TRACE_LANGS.includes(b.language) ? b.language : 'text',
      kind: TRACE_KINDS.includes(b.kind) ? b.kind : 'edit',
      status: TRACE_STATUS.includes(b.status) ? b.status : 'normal',
      diff: b.diff === true, open: b.open !== false }];
  });
}
export function traceMarkdown(blocks) {
  return normalizeTrace(blocks).map(b => {
    const ticks = Math.max(3, ...Array.from(b.code.matchAll(/`+/g), m => m[0].length + 1));
    const fence = '`'.repeat(ticks);
    return [b.title,b.description,b.code ? fence+(b.diff?'diff':b.language)+'\n'+b.code+'\n'+fence : ''].filter(Boolean).join('\n\n');
  }).join('\n\n');
}
export function traceLineType(line, diff, status) {
  if (diff && line.startsWith('+') && !line.startsWith('+++')) return 'added';
  if (diff && line.startsWith('-') && !line.startsWith('---')) return 'removed';
  if (status === 'error' && /\berror\b/i.test(line)) return 'error';
  return '';
}
