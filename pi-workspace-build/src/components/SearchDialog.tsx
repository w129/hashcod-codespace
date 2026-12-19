// Port of PI-Desktop's SearchDialog.tsx + SearchSessionResults/SearchHighlight (same DOM/classes). Searches session titles, project names
// and messages straight from the store (no remote index). Pages/commands/plugins of the original have no equivalent here.
import React, { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp, actions } from '../store';
import { IconChat, IconNewSession, IconSearch, IconSettings } from './icons';

const GROUP_KEYS = ['today', 'yesterday', 'previous7Days', 'previous30Days', 'earlier'];
const DAY = 86400000;
const groupKeyFor = (ts, start) => (!ts ? 'earlier' : ts >= start ? 'today' : ts >= start - DAY ? 'yesterday' : ts >= start - 7 * DAY ? 'previous7Days' : ts >= start - 30 * DAY ? 'previous30Days' : 'earlier');
const isDefaultTitle = title => { const v = (title || '').trim().toLowerCase(); return !v || ['sesión nueva', 'new task', 'new chat'].includes(v); };
const MAX_MATCHES = 3;

function matchRanges(text, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hay = text.toLowerCase(), ranges = [];
  for (let from = 0; ;) { const at = hay.indexOf(q, from); if (at < 0) break; ranges.push([at, at + q.length]); from = at + q.length; }
  return ranges;
}
function SearchHighlight({ text, query }) {
  const ranges = matchRanges(text, query);
  let end = 0;
  return (
    <>
      {ranges.map(([start, next]) => { const before = text.slice(end, start); end = next; return <Fragment key={start}>{before}<mark className="search-hit">{text.slice(start, next)}</mark></Fragment>; })}
      {text.slice(end)}
    </>
  );
}
function messageText(message) {
  const c = message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(b => (typeof b === 'string' ? b : b?.type === 'text' ? b.text : '')).filter(Boolean).join('\n');
  return '';
}
const snippetOf = (text, query) => {
  const flat = text.replace(/\s+/g, ' ');
  const at = flat.toLowerCase().indexOf(query.trim().toLowerCase());
  const from = Math.max(0, at - 40);
  return (from > 0 ? '…' : '') + flat.slice(from, from + 140) + (from + 140 < flat.length ? '…' : '');
};

export function SearchDialog({ open, onClose }) {
  const { t } = useTranslation();
  const sessions = useApp(s => s.sessions), projects = useApp(s => s.projects), running = useApp(s => s.running);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => { if (open) { setActive(0); setQuery(''); } }, [open]);
  useEffect(() => { setActive(0); }, [query]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const candidates = [];
    for (const session of sessions) {
      if (!q && isDefaultTitle(session.title)) continue;
      const projectLabel = projects.find(p => p.id === session.projectId)?.name || t('nav.temporarySessions');
      let hit;
      if (q) {
        const metadataMatch = (session.title || '').toLowerCase().includes(q) || projectLabel.toLowerCase().includes(q);
        const matches = [];
        let messageCount = 0;
        (session.messages || []).forEach((message, index) => {
          if (message.role !== 'user' && message.role !== 'assistant') return;
          const text = messageText(message);
          if (!text.toLowerCase().includes(q)) return;
          messageCount += 1;
          if (matches.length < MAX_MATCHES) matches.push({ messageId: String(index), role: message.role, createdAt: message.turn?.endedAt || session.updatedAt, snippet: snippetOf(text, q) });
        });
        if (!metadataMatch && !messageCount) continue;
        hit = { metadataMatch, messageCount, matches };
      }
      candidates.push({ session, projectLabel, hit });
    }
    candidates.sort((a, b) => (b.session.updatedAt || 0) - (a.session.updatedAt || 0) || a.session.id.localeCompare(b.session.id));
    let index = 1;
    return (q ? candidates : candidates.slice(0, 30)).map(row => { const optionIndex = index; index += 1 + (row.hit?.matches.length ?? 0); return { ...row, optionIndex }; });
  }, [sessions, projects, query, t]);

  const groups = useMemo(() => {
    const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const byKey = new Map();
    for (const row of rows) { const key = groupKeyFor(row.session.updatedAt, start); if (!byKey.has(key)) byKey.set(key, []); byKey.get(key).push(row); }
    return GROUP_KEYS.filter(k => byKey.has(k)).map(key => ({ key, rows: byKey.get(key) }));
  }, [rows]);

  const sessionOptionCount = rows.reduce((n, row) => n + 1 + (row.hit?.matches.length ?? 0), 0);
  const settingsIndex = sessionOptionCount + 1;
  const showSettings = !!query.trim() && t('nav.settings').toLowerCase().includes(query.trim().toLowerCase());
  const optionCount = settingsIndex + (showSettings ? 1 : 0);
  useEffect(() => { setActive(v => Math.min(v, optionCount - 1)); }, [optionCount]);
  useEffect(() => { if (open) document.getElementById(`global-search-option-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);
  if (!open) return null;

  const finish = () => { onClose(); requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-input')?.focus({ preventScroll: true })); };
  const run = async row => {
    try { if (row) actions.selectSession(row.session.id); else await actions.createSession(); finish(); } catch (error) { onClose(); }
  };
  const openSettings = () => { actions.setPage('settings'); onClose(); };
  const runActive = () => {
    if (active === 0) return void run(null);
    for (const row of rows) { if (active >= row.optionIndex && active <= row.optionIndex + (row.hit?.matches.length ?? 0)) return void run(row); }
    if (showSettings && active === settingsIndex) openSettings();
  };

  return (
    <div className="search-overlay" onClick={onClose}>
      <div className="search-dialog" role="dialog" aria-modal="true" aria-label={t('nav.search')} onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.nativeEvent.isComposing || event.keyCode === 229) return; if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}>
        <div className="search-input-row">
          <IconSearch size={16} aria-hidden />
          <input
            className="search-input" role="combobox" aria-expanded="true" aria-controls="global-search-results" aria-activedescendant={`global-search-option-${active}`}
            aria-label={t('nav.search')} placeholder={t('search.placeholder')} value={query} maxLength={500} autoFocus spellCheck={false} autoCorrect="off" autoCapitalize="off"
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape') { event.preventDefault(); onClose(); }
              if (event.key === 'ArrowDown') { event.preventDefault(); setActive(v => Math.min(v + 1, optionCount - 1)); }
              if (event.key === 'ArrowUp') { event.preventDefault(); setActive(v => Math.max(v - 1, 0)); }
              if (event.key === 'Enter') { event.preventDefault(); runActive(); }
            }}
          />
        </div>
        <div id="global-search-results" className="search-results" role="listbox" aria-label={t('nav.search')}>
          <button id="global-search-option-0" type="button" role="option" aria-selected={active === 0} className={`search-item ${active === 0 ? 'active' : ''}`} onMouseEnter={() => setActive(0)} onClick={() => void run(null)}>
            <IconNewSession size={15} className="search-item-icon" />
            <span className="search-item-title">{t('nav.newTask')}</span>
          </button>
          {groups.map(group => (
            <div key={group.key} role="presentation">
              <div className="search-group-label" role="presentation">{t(`search.${group.key}`)}</div>
              {group.rows.map(row => (
                <div key={row.session.id} role="presentation">
                  <button id={`global-search-option-${row.optionIndex}`} type="button" role="option" aria-selected={active === row.optionIndex} className={`search-item ${active === row.optionIndex ? 'active' : ''}`} title={row.session.title} onMouseEnter={() => setActive(row.optionIndex)} onClick={() => void run(row)}>
                    <IconChat size={15} className="search-item-icon" />
                    <span className="search-session-details">
                      <span className="search-item-title"><SearchHighlight text={row.session.title} query={query} /></span>
                      <span className="search-item-meta search-session-meta">
                        <span className="search-item-project"><SearchHighlight text={row.projectLabel} query={query} /></span>
                        {row.hit?.metadataMatch ? <span className="search-item-badge">{t('search.metadataMatch')}</span> : null}
                        {row.hit?.messageCount ? <span className="search-item-badge">{t('search.messageMatches', { count: row.hit.messageCount })}</span> : null}
                      </span>
                    </span>
                    {running === row.session.id ? <span className="search-item-running" aria-label={t('nav.sessionRunning')} /> : null}
                  </button>
                  {row.hit?.matches.map((match, index) => {
                    const optionIndex = row.optionIndex + index + 1;
                    return (
                      <button key={match.messageId} id={`global-search-option-${optionIndex}`} type="button" role="option" aria-selected={active === optionIndex} className={`search-item search-message-hit ${active === optionIndex ? 'active' : ''}`} onMouseEnter={() => setActive(optionIndex)} onClick={() => void run(row)}>
                        <span className="search-message-meta">{match.role === 'user' ? t('search.user') : t('search.assistant')} · {new Date(match.createdAt).toLocaleString()}</span>
                        <span className="search-message-snippet"><SearchHighlight text={match.snippet} query={query} /></span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
          {showSettings ? (
            <div role="presentation">
              <button id={`global-search-option-${settingsIndex}`} type="button" role="option" aria-selected={active === settingsIndex} className={`search-item ${active === settingsIndex ? 'active' : ''}`} onMouseEnter={() => setActive(settingsIndex)} onClick={openSettings}>
                <IconSettings size={15} className="search-item-icon" />
                <span className="search-item-title"><SearchHighlight text={t('nav.settings')} query={query} /></span>
              </button>
            </div>
          ) : null}
          {rows.length === 0 && !showSettings && query.trim() ? <div className="search-empty">{t('search.empty')}</div> : null}
        </div>
      </div>
    </div>
  );
}
