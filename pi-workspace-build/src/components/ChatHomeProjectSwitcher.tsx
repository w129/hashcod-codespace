// The underlined project name in the home hero (PI-Desktop's HomeProjectSwitcher.tsx): a searchable list of the user's projects.
// Cloning and opening folders have no equivalent here and are not offered.
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { actions, useApp } from '../store';
import { IconCheck, IconFolder, IconSearch } from './icons';
import { AnchoredMenu } from './ComposerMenu';
import { cx } from './ChatModel';

export function HomeProjectSwitcher({ name }) {
  const { t } = useTranslation();
  const projects = useApp(s => s.projects), activeId = useApp(s => s.activeProjectId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const visible = useMemo(() => { const needle = query.trim().toLowerCase(); return needle ? projects.filter(p => p.name.toLowerCase().includes(needle)) : projects; }, [projects, query]);
  const close = () => setOpen(false);
  const select = project => { close(); if (project.id !== activeId) actions.selectProject(project.id); };
  const onMenuKeyDown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setHighlight(h => (visible.length ? (h + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length : 0)); }
    else if (event.key === 'Enter' && visible[highlight]) { event.preventDefault(); select(visible[highlight]); }
  };
  return (
    <AnchoredMenu className="home-project-switcher" open={open} onClose={close} menuClassName="home-project-switcher-menu" label={t('project.switchProject')} role="menu" align="start" side="bottom" initialFocus="input" onMenuKeyDown={onMenuKeyDown}
      trigger={ref => (
        <button ref={ref} type="button" className="project-underline" data-testid="home-project-switcher" aria-haspopup="menu" aria-expanded={open} aria-label={`${t('project.switchProject')}: ${name}`} title={t('project.switchProject')}
          onClick={() => { if (open) { close(); return; } setQuery(''); setHighlight(0); setOpen(true); }}>{name}</button>
      )}>
      <label className="home-project-switcher-search">
        <IconSearch size={13} aria-hidden />
        <span className="sr-only">{t('project.searchPlaceholder')}</span>
        <input type="text" value={query} placeholder={t('project.searchPlaceholder')} aria-label={t('project.searchPlaceholder')} spellCheck={false} autoCorrect="off" autoCapitalize="off" autoComplete="off" onChange={e => { setQuery(e.target.value); setHighlight(0); }} />
      </label>
      <div className="home-project-switcher-list" role="none">
        {visible.length === 0 ? <div className="home-project-switcher-empty">{t('project.noSearchResults')}</div> : visible.map((project, index) => {
          const current = project.id === activeId;
          return (
            <button key={project.id} type="button" role="menuitemradio" tabIndex={-1} aria-checked={current} title={project.name} className={cx('home-project-switcher-item', current && 'is-current', highlight === index && 'is-active')} onMouseEnter={() => setHighlight(index)} onClick={() => select(project)}>
              <IconFolder size={14} aria-hidden />
              <span className="home-project-switcher-item-name">{project.name}</span>
              {current ? <IconCheck size={14} className="home-project-switcher-check" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
    </AnchoredMenu>
  );
}
