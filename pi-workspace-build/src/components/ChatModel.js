// Data layer for the transcript: turns the engine's persisted messages (user / assistant{text, toolCalls} / tool{results})
// plus the store's streaming `live` items into the entries PI-Desktop's transcript renders (user rows and assistant turns).
export const cx = (...parts) => parts.filter(Boolean).join(' ');

export const DENIED_TEXT = 'El usuario denegó esta acción.';

/** Entries: {kind:'user', id, text} | {kind:'turn', id, parts:[{kind:'text', id, text} | {kind:'tool', id, call, result, depth}], startedAt, endedAt, live} */
export function buildEntries(messages = [], live = []) {
  const entries = [];
  let turn = null;
  const byCall = new Map();
  const ensureTurn = id => (turn ||= (entries.push({ kind: 'turn', id, parts: [], live: false }), entries[entries.length - 1]));
  messages.forEach((m, i) => {
    if (m.role === 'user') { turn = null; entries.push({ kind: 'user', id: `u${i}`, text: m.content || '' }); return; }
    if (m.role === 'assistant') {
      const t = ensureTurn(`t${i}`);
      if (m.turn && !t.startedAt) { t.startedAt = m.turn.startedAt; t.endedAt = m.turn.endedAt; }
      if (m.text) t.parts.push({ kind: 'text', id: `a${i}`, text: m.text });
      for (const call of m.toolCalls || []) { const part = { kind: 'tool', id: call.id || `c${i}-${t.parts.length}`, call, result: null, depth: 0 }; t.parts.push(part); byCall.set(call.id, part); }
    } else if (m.role === 'tool') {
      for (const r of m.results || []) { const part = byCall.get(r.id); if (part) part.result = { content: r.content, isError: r.isError, ms: r.ms }; }
    }
  });
  if (live.length) {
    let liveTurn = null;
    live.forEach((item, i) => {
      if (item.kind === 'user') { liveTurn = null; entries.push({ kind: 'user', id: `lu${i}`, text: item.text }); return; }
      if (!liveTurn) { liveTurn = { kind: 'turn', id: `lt${i}`, parts: [], live: true, startedAt: Date.now() }; entries.push(liveTurn); }
      if (item.kind === 'text') { if (!item.depth) liveTurn.parts.push({ kind: 'text', id: `la${i}`, text: item.text }); }
      else if (item.kind === 'tool') liveTurn.parts.push({ kind: 'tool', id: item.call.id || `lc${i}`, call: item.call, result: item.result || null, depth: item.depth || 0 });
    });
  }
  return entries;
}

/** The last text of a turn is the answer; everything before it is the "process" (PI-Desktop's projectTurnProcess). */
export function projectTurn(turn) {
  const last = turn.parts[turn.parts.length - 1];
  const answer = last && last.kind === 'text' && last.text.trim() ? last : null;
  return { process: turn.parts.filter(p => p !== answer), responses: answer ? [answer] : [] };
}

/** Groups consecutive tool parts into one activity group; text parts stay single (PI-Desktop's render blocks). */
export function blocksOf(parts) {
  const blocks = [];
  for (const part of parts) {
    const last = blocks[blocks.length - 1];
    if (part.kind === 'tool' && last && last.kind === 'activity') last.items.push(part);
    else if (part.kind === 'tool') blocks.push({ kind: 'activity', items: [part] });
    else blocks.push({ kind: 'text', part });
  }
  return blocks;
}

export const ACTION_OF = { list_files: 'list', read_file: 'read', write_file: 'write', edit_file: 'edit', delete_file: 'use', search: 'search', update_plan: 'todo', delegate: 'delegate' };
export const toolAction = name => ACTION_OF[name] || 'use';
export const toolStatus = (part, active) => (part.result ? (part.result.isError ? (part.result.content === DENIED_TEXT ? 'denied' : 'error') : 'success') : active ? 'running' : 'success');

export function toolSummary(call, t) {
  const input = call.input || {};
  switch (call.name) {
    case 'read_file': return String(input.path || '') + (input.start || input.end ? ` (${input.start || 1}-${input.end || '…'})` : '');
    case 'write_file': case 'edit_file': case 'delete_file': return String(input.path || '');
    case 'list_files': return String(input.prefix || '');
    case 'search': return String(input.query || '');
    case 'delegate': return String(input.task || '').replace(/\s+/g, ' ').slice(0, 120);
    case 'update_plan': return Array.isArray(input.items) ? t('chat.processingSteps', { count: input.items.length }) : '';
    default: return '';
  }
}

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds)), h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60, parts = [];
  if (h) parts.push(`${h}h`); if (m) parts.push(`${m}m`); if (s) parts.push(`${s}s`);
  return parts.length ? parts.join(' ') : '0s';
}

export const formatTokens = n => (n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k` : String(n));

/** Disclosure state: follows `auto` until the user toggles it by hand (PI-Desktop's useAutomaticDisclosure, reduced). */
import { useState } from 'react';
export function useDisclosure(auto) {
  const [manual, setManual] = useState(null);
  const open = manual === null ? auto : manual;
  return { open, toggle: () => setManual(!open), collapse: () => setManual(false) };
}
