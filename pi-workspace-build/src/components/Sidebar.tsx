// Port of PI-Desktop's Sidebar.tsx (same DOM/classes): brand header, pinned + standalone sessions, project groups with thread rows,
// row/section menus, footer. Data comes from the store; features with no equivalent here (archive, fork, drag-move, remote, plugins,
// scheduled, notifications, hover card, resize, multi-select) are not rendered.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp, actions, toast } from '../store';
import { portalToBody } from '../lib/portal-visibility';
import { TooltipButton, cx } from './ui';
import { BrandLogo } from './BrandLogo';
import { SidebarNameDialog } from './SidebarNameDialog';
import { SidebarProjectDeleteDialog } from './SidebarProjectDeleteDialog';
import { IconArrowUpDown, IconCheck, IconChevronDown, IconCircleAlert, IconFolder, IconMore, IconNewProject, IconNewSession, IconPencil, IconPin, IconSettings, IconSidebar, IconStar, IconTrash, IconX } from './icons';

const MAX_VISIBLE_SESSIONS = 10;
const MENU_PADDING = 8, MENU_MAX_HEIGHT = 360;
const DAY = 86400000;
const clampTop = (top, viewportHeight) => Math.max(MENU_PADDING, Math.min(top, viewportHeight - MENU_MAX_HEIGHT - MENU_PADDING));
const isDefaultTitle = title => { const v = (title || '').trim().toLowerCase(); return !v || ['sesión nueva', 'new task', 'new chat'].includes(v); };
const timeGroup = (ts, now = new Date()) => {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (!ts) return 'older14d';
  if (ts >= start) return 'today';
  if (ts >= start - DAY) return 'yesterday';
  if (ts >= start - 6 * DAY) return 'thisWeek';
  if (ts >= start - 13 * DAY) return 'older14d';
  return 'archived';
};
const GROUPS = ['today', 'yesterday', 'thisWeek', 'older14d', 'archived'];
const GROUP_KEYS = { yesterday: 'nav.timeGroupYesterday', thisWeek: 'nav.timeGroupThisWeek', older14d: 'nav.timeGroupOlder14d', archived: 'nav.timeGroupArchived' };
const buildId = () => { try { const src = [...document.scripts].map(s => s.src).find(s => /assets\/app-[0-9a-f]+\.js/.test(s)); return src ? src.match(/app-([0-9a-f]+)\.js/)[1].slice(0, 7) : ''; } catch { return ''; } };

export function Sidebar() {
  const { t } = useTranslation();
  const sessions = useApp(s => s.sessions), projects = useApp(s => s.projects);
  const activeSessionId = useApp(s => s.activeSessionId), activeProjectId = useApp(s => s.activeProjectId);
  const page = useApp(s => s.page), running = useApp(s => s.running), pendingPermission = useApp(s => s.pendingPermission);

  const [sortOpen, setSortOpen] = useState(false);
  const [sort, setSortValue] = useState('recent');
  const [sessionMenu, setSessionMenu] = useState(null), [projectMenu, setProjectMenu] = useState(null), [sectionMenu, setSectionMenu] = useState(null);
  const [menuPosition, setMenuPosition] = useState(null);
  const [armedDelete, setArmedDelete] = useState(null);
  const [renameFor, setRenameFor] = useState(null), [editProjectFor, setEditProjectFor] = useState(null), [deleteProjectFor, setDeleteProjectFor] = useState(null), [createProject, setCreateProject] = useState(false);
  const [expandedProjectSessions, setExpandedProjectSessions] = useState({});
  const menuTriggerRef = useRef(null), menuFirstItemRef = useRef(null);

  useEffect(() => { if (!armedDelete) return undefined; const timer = setTimeout(() => setArmedDelete(null), 3200); return () => clearTimeout(timer); }, [armedDelete]);

  const closeMenus = useCallback((restoreFocus = true) => {
    const trigger = menuTriggerRef.current;
    setSortOpen(false); setSessionMenu(null); setProjectMenu(null); setSectionMenu(null); setMenuPosition(null); setArmedDelete(null);
    if (restoreFocus && trigger) requestAnimationFrame(() => trigger.focus());
  }, []);
  const placeMenu = event => { const rect = event.currentTarget.getBoundingClientRect(); setMenuPosition({ top: clampTop(rect.bottom + 4, window.innerHeight), left: Math.max(MENU_PADDING, rect.right + 4) }); };
  const placeMenuAtPoint = (x, y) => setMenuPosition({ top: clampTop(y + 4, window.innerHeight), left: Math.max(MENU_PADDING, x + 4) });
  const openSessionRowMenu = (id, trigger) => { menuTriggerRef.current = trigger; setSortOpen(false); setProjectMenu(null); setSectionMenu(null); setSessionMenu(id); };
  const openProjectRowMenu = (id, trigger) => { menuTriggerRef.current = trigger; setSortOpen(false); setSessionMenu(null); setSectionMenu(null); setProjectMenu(id); };
  const openSectionMenu = (section, x, y) => { menuTriggerRef.current = null; setSortOpen(false); setSessionMenu(null); setProjectMenu(null); placeMenuAtPoint(x, y); setSectionMenu(section); };
  const anyMenu = sessionMenu || projectMenu || sectionMenu || sortOpen;

  useEffect(() => {
    if (!anyMenu) return undefined;
    const onPointer = e => {
      if (e.button === 2 || (e.pointerType === 'mouse' && e.buttons === 2)) return;
      if (e.target?.closest?.('.sidebar-popover, .sidebar-row-menu')) return;
      closeMenus(false);
    };
    const onKey = e => { if (e.key === 'Escape') closeMenus(); };
    const onViewportChange = () => closeMenus(false);
    window.addEventListener('pointerdown', onPointer); window.addEventListener('keydown', onKey); window.addEventListener('resize', onViewportChange);
    return () => { window.removeEventListener('pointerdown', onPointer); window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onViewportChange); };
  }, [anyMenu, closeMenus]);
  useEffect(() => { if (anyMenu) requestAnimationFrame(() => menuFirstItemRef.current?.focus()); }, [anyMenu]);

  const onMenuKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); closeMenus(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)'));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  const taskTitle = useCallback(title => (isDefaultTitle(title) ? t('chat.untitledTask') : (title || '').trim()), [t]);
  const reportError = error => toast(error instanceof Error ? error.message : String(error), 'error');
  const focusComposer = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-input')?.focus());
  const selectSession = id => { actions.selectSession(id); focusComposer(); };

  const compare = useCallback((a, b) => {
    if (sort === 'name') { const by = taskTitle(a.title).localeCompare(taskTitle(b.title), undefined, { sensitivity: 'base' }); if (by) return by; }
    else if (sort === 'oldest') { const by = (a.createdAt || 0) - (b.createdAt || 0); if (by) return by; }
    else if (sort === 'created') { const by = (b.createdAt || 0) - (a.createdAt || 0); if (by) return by; }
    else { const by = (b.updatedAt || 0) - (a.updatedAt || 0); if (by) return by; }
    return a.id.localeCompare(b.id);
  }, [sort, taskTitle]);

  const pinnedSessions = useMemo(() => sessions.filter(s => s.pinned).sort(compare), [sessions, compare]);
  const pinnedIds = useMemo(() => new Set(pinnedSessions.map(s => s.id)), [pinnedSessions]);
  const temporarySessions = useMemo(() => sessions.filter(s => !s.projectId).sort(compare), [sessions, compare]);
  const temporaryHistory = useMemo(() => temporarySessions.filter(s => !pinnedIds.has(s.id)), [temporarySessions, pinnedIds]);
  const projectEntries = useMemo(() => {
    const list = projects.map(p => ({ id: p.id, name: p.name, pinned: !!p.pinned, collapsed: !!p.collapsed, active: p.id === activeProjectId, sessions: sessions.filter(s => s.projectId === p.id).sort(compare) }));
    return [...list.filter(p => p.pinned), ...list.filter(p => !p.pinned)];
  }, [projects, sessions, activeProjectId, compare]);
  const projectName = id => projects.find(p => p.id === id)?.name || '';

  const sessionStatus = session => {
    if (pendingPermission && running === session.id) return 'permission';
    if (running === session.id) return 'running';
    if (page === 'chat' && activeSessionId === session.id) return 'selected';
    return null;
  };
  const renderSessionStatus = status => {
    const labelKey = status === 'running' ? 'nav.sessionRunning' : status === 'selected' ? 'nav.sessionSelected' : status === 'completed' ? 'nav.sessionCompleted' : status === 'failed' ? 'nav.sessionFailed' : 'nav.sessionPermission';
    const label = t(labelKey, { defaultValue: status === 'permission' ? 'Permission required' : status });
    return (
      <span className={`thread-item-status ${status}`} aria-label={label} title={label}>
        {status === 'completed' ? <IconCheck size={10} aria-hidden /> : null}
        {status === 'failed' ? <IconCircleAlert size={11} aria-hidden /> : null}
      </span>
    );
  };

  const toggleSessionPin = session => {
    actions.toggleSessionPin(session.id); closeMenus(false);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-sidebar-session-row="${CSS.escape(session.id)}"] [data-action="session-menu"]`);
      (row || document.querySelector<HTMLElement>('[data-action="session-sort"]'))?.focus();
    });
  };
  const deleteSession = session => { closeMenus(); actions.removeSession(session.id).catch(reportError); };
  const requestDeleteSession = session => { if (armedDelete !== session.id) { setArmedDelete(session.id); return; } setArmedDelete(null); deleteSession(session); };
  const toggleProjectPin = entry => { actions.toggleProjectPin(entry.id); closeMenus(false); };
  const setCollapsed = (id, value) => { actions.setProjectCollapsed(id, value); };
  const toggleProject = async entry => { if (!entry.active) actions.selectProject(entry.id); setCollapsed(entry.id, !entry.collapsed); };
  const createProjectSession = entry => { actions.createSession({ projectId: entry.id }).then(focusComposer).catch(reportError); };
  const setSort = value => { setSortValue(value); closeMenus(); };

  const renderSessionRows = (items, options: { temporary?: boolean; global?: boolean } = {}) => items.map(session => {
    const temporary = options.temporary ?? !session.projectId;
    const active = page === 'chat' && activeSessionId === session.id;
    const status = sessionStatus(session);
    return (
      <div
        key={session.id}
        className={`thread-item ${active ? 'active' : ''}`}
        data-sidebar-session-row={session.id}
        onClick={event => { if ((event.target as Element)?.closest('button, [data-action]')) return; selectSession(session.id); }}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); placeMenuAtPoint(event.clientX, event.clientY); openSessionRowMenu(session.id, event.currentTarget.querySelector('[data-action="session-menu"]')); }}
      >
        {status ? renderSessionStatus(status) : null}
        <button type="button" className="thread-item-main" onClick={() => selectSession(session.id)} aria-current={active ? 'page' : undefined}>
          {session.pinned ? <IconPin size={11} className="thread-item-pin" aria-hidden /> : null}
          <span className="thread-item-title">{taskTitle(session.title)}</span>
          {options.global ? <span className="thread-item-project">{temporary ? t('nav.hoverCardTemporarySpace') : projectName(session.projectId)}</span> : null}
        </button>
        <div className="sidebar-row-actions">
          <TooltipButton
            type="button" className="thread-item-more" data-action="session-menu"
            tooltip={t('nav.sessionActions', { defaultValue: 'Session actions' })} ariaLabel={t('nav.sessionActions', { defaultValue: 'Session actions' })}
            aria-haspopup="menu" aria-expanded={sessionMenu === session.id}
            onClick={event => { event.stopPropagation(); if (sessionMenu === session.id) { closeMenus(); return; } placeMenu(event); openSessionRowMenu(session.id, event.currentTarget); }}
          >
            <IconMore size={14} />
          </TooltipButton>
        </div>
      </div>
    );
  });

  const renderProjectGroup = entry => {
    const projectId = `sidebar-project-${entry.id}`;
    const isMenuOpen = projectMenu === entry.id;
    const expanded = expandedProjectSessions[entry.id] ?? false;
    const history = entry.sessions.filter(s => !pinnedIds.has(s.id));
    const visible = expanded ? history : history.slice(0, MAX_VISIBLE_SESSIONS);
    const hiddenCount = history.length - visible.length;
    const renderTimeGrouped = list => {
      const result = [];
      const buckets = new Map();
      for (const s of list) { const g = timeGroup(s.updatedAt); if (!buckets.has(g)) buckets.set(g, []); buckets.get(g).push(s); }
      for (const group of GROUPS) {
        const rows = buckets.get(group);
        if (!rows?.length) continue;
        if (group !== 'today') result.push(<div key={`group-header-${group}`} className="sidebar-time-group-header">{t(GROUP_KEYS[group])}</div>);
        result.push(...renderSessionRows(rows, { temporary: false }));
      }
      if (hiddenCount > 0) result.push(<button key="load-more" type="button" className="sidebar-load-more" onClick={() => setExpandedProjectSessions(prev => ({ ...prev, [entry.id]: true }))}>{t('nav.loadMoreCount', { count: hiddenCount })}</button>);
      return result;
    };
    return (
      <section key={entry.id} className="sidebar-session-group project-group" aria-labelledby={projectId} data-sidebar-project-group={entry.id} data-current-workspace={entry.active ? 'true' : undefined}>
        <div
          className="sidebar-session-group-header"
          onClick={event => { if ((event.target as Element)?.closest('button, [data-action]')) return; void toggleProject(entry); }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); placeMenuAtPoint(event.clientX, event.clientY); openProjectRowMenu(entry.id, event.currentTarget.querySelector('.project-more')); }}
        >
          <TooltipButton
            type="button" id={projectId} className="sidebar-session-group-title project-toggle"
            tooltip={entry.name} tooltipDelayMs={500} tooltipClassName="ui-tooltip-path" ariaLabel={entry.name}
            aria-expanded={!entry.collapsed} aria-controls={`${projectId}-sessions`} data-action="toggle-project-collapse"
            onDragStart={event => event.preventDefault()}
            onClick={() => void toggleProject(entry)}
          >
            <IconChevronDown size={13} className={`sidebar-disclosure-icon ${entry.collapsed ? 'collapsed' : ''}`} />
            {entry.pinned ? <IconStar size={13} fill="currentColor" className="sidebar-project-pin" aria-hidden /> : <IconFolder size={13} aria-hidden />}
            <span>{entry.name}</span>
            {entry.active ? <span className="sidebar-project-active-dot" aria-label={t('project.active', { defaultValue: 'Active' })} /> : null}
          </TooltipButton>
          <div className="sidebar-menu-wrap">
            <TooltipButton
              type="button" className="thread-item-more project-more"
              tooltip={t('project.openActions', { name: entry.name })} ariaLabel={t('project.openActions', { name: entry.name })}
              aria-haspopup="menu" aria-expanded={isMenuOpen}
              onClick={event => { event.stopPropagation(); if (isMenuOpen) { closeMenus(); return; } placeMenu(event); openProjectRowMenu(entry.id, event.currentTarget); }}
            >
              <IconMore size={14} />
            </TooltipButton>
          </div>
          <TooltipButton type="button" className="sidebar-session-group-add" tooltip={t('project.newTask')} ariaLabel={t('project.newTask')} onClick={() => createProjectSession(entry)}>
            <IconNewSession size={13} />
          </TooltipButton>
        </div>
        <div id={`${projectId}-sessions`} className={`sidebar-session-group-body project ${entry.collapsed ? 'collapsed' : ''}`} role="region" aria-hidden={entry.collapsed} inert={entry.collapsed ? true : undefined}>
          <div className="sidebar-session-group-clip">
            <div className="sidebar-session-group-list">
              {entry.sessions.length > 0 ? renderTimeGrouped(visible) : <div className="sidebar-session-empty">{t('nav.noProjectSessions')}</div>}
            </div>
          </div>
        </div>
      </section>
    );
  };

  const renderFloatingMenu = () => {
    if (!menuPosition || !anyMenu) return null;
    const style = { top: menuPosition.top, left: menuPosition.left };
    if (sectionMenu) {
      const isSessions = sectionMenu === 'sessions';
      const Icon = isSessions ? IconNewSession : IconNewProject;
      return portalToBody(
        <div className="sidebar-row-menu sidebar-floating-menu sidebar-section-menu" role="menu" data-sidebar-section-menu={sectionMenu} onKeyDown={onMenuKeyDown} style={style}>
          <button ref={menuFirstItemRef} type="button" role="menuitem" data-action={isSessions ? 'new-standalone-session' : 'new-project'} onClick={() => { closeMenus(false); if (isSessions) actions.createSession({ projectId: null }).catch(reportError); else setCreateProject(true); }}>
            <Icon size={14} /><span>{isSessions ? t('nav.newTemporarySession') : t('nav.newProject')}</span>
          </button>
        </div>,
      );
    }
    if (sortOpen) {
      const labels = { recent: t('nav.sortRecent'), oldest: t('nav.sortOldest'), name: t('nav.sortName'), created: t('nav.sortCreated') };
      return portalToBody(
        <div className="sidebar-popover sidebar-sort-menu sidebar-floating-menu" role="menu" onKeyDown={onMenuKeyDown} style={style}>
          <div className="sidebar-popover-title">{t('nav.sortSessions')}</div>
          {['recent', 'oldest', 'name', 'created'].map((value, index) => (
            <button ref={index === 0 ? menuFirstItemRef : undefined} key={value} type="button" role="menuitemradio" aria-checked={sort === value} className={sort === value ? 'selected' : ''} data-sort={value} onClick={() => setSort(value)}>
              <span>{labels[value]}</span>
              {sort === value ? <span className="sidebar-sort-check">✓</span> : null}
            </button>
          ))}
        </div>,
      );
    }
    const session = sessionMenu ? sessions.find(s => s.id === sessionMenu) : undefined;
    const entry = projectMenu ? projectEntries.find(p => p.id === projectMenu) : undefined;
    if (!session && !entry) return null;
    return portalToBody(
      <div className="sidebar-row-menu sidebar-floating-menu" role="menu" onKeyDown={onMenuKeyDown} style={style}>
        {session ? (
          <>
            <button ref={menuFirstItemRef} type="button" role="menuitem" data-action="rename-session" onClick={() => { closeMenus(false); setRenameFor(session); }}>
              <IconPencil size={14} />{t('nav.renameTask')}
            </button>
            <button type="button" role="menuitem" data-action="toggle-session-pin" onClick={() => toggleSessionPin(session)}>
              <IconPin size={14} />{session.pinned ? t('nav.unpinTask') : t('nav.pinTask')}
            </button>
            <button type="button" role="menuitem" className={cx('danger', armedDelete === session.id && 'is-armed')} data-action="delete-session" data-armed={armedDelete === session.id ? 'true' : undefined} onClick={() => requestDeleteSession(session)}>
              <IconX size={14} />{armedDelete === session.id ? t('nav.deleteTaskConfirm') : t('nav.deleteTask')}
            </button>
          </>
        ) : null}
        {entry ? (
          <>
            <button ref={menuFirstItemRef} type="button" role="menuitem" data-action="edit-project" onClick={() => { closeMenus(false); setEditProjectFor(entry); }}>
              <IconPencil size={14} />{t('project.edit')}
            </button>
            <button type="button" role="menuitem" data-action="toggle-project-pin" onClick={() => toggleProjectPin(entry)}>
              <IconPin size={14} />{entry.pinned ? t('project.unpin') : t('project.pin')}
            </button>
            <button type="button" role="menuitem" className="danger" data-action="delete-project" onClick={() => { closeMenus(false); setDeleteProjectFor(entry); }}>
              <IconTrash size={14} />{t('project.delete')}
            </button>
          </>
        ) : null}
      </div>,
    );
  };

  const build = buildId();
  const buildTitle = t('nav.checkForUpdates');
  const closeAll = () => closeMenus(false);

  return (
    <aside className="sidebar sidebar-surface">
      <div className="sidebar-header">
        <TooltipButton type="button" className="brand no-drag" data-nav="home" tooltip={t('nav.home')} ariaLabel={t('nav.home')} onClick={() => actions.setPage('chat')}>
          <BrandLogo size={20} />
          <span>{t('app.shellName')}</span>
        </TooltipButton>
        <div className="sidebar-header-actions no-drag">
          <TooltipButton type="button" className="icon-btn icon-btn-square" tooltip={`${t('nav.collapseSidebar')} (Ctrl+B)`} ariaLabel={t('nav.collapseSidebar')} aria-expanded={true} data-nav="toggle-sidebar" onClick={actions.toggleSidebar}>
            <IconSidebar size={15} />
          </TooltipButton>
        </div>
      </div>

      <div className="sidebar-body no-drag">
        {pinnedSessions.length > 0 ? (
          <section className="sidebar-pinned-sessions" aria-labelledby="sidebar-pinned-label" data-sidebar-session-section="pinned">
            <div className="sidebar-list-toolbar sidebar-list-toolbar-secondary">
              <span id="sidebar-pinned-label" className="sidebar-list-label">{t('nav.pinnedSessions')}</span>
            </div>
            <div className="sidebar-session-group-body pinned" onScroll={closeAll}>{renderSessionRows(pinnedSessions, { global: true })}</div>
          </section>
        ) : null}

        <section className="sidebar-standalone-sessions" aria-labelledby="sidebar-standalone-sessions-label" data-sidebar-session-section="temporary">
          <div
            className="sidebar-list-toolbar sidebar-list-toolbar-secondary" data-sidebar-section="sessions"
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); openSectionMenu('sessions', event.clientX, event.clientY); }}
            onPointerDown={event => { if (event.button === 2) event.preventDefault(); }}
          >
            <span id="sidebar-standalone-sessions-label" className="sidebar-list-label">{t('nav.sessions')}</span>
            <div className="sidebar-toolbar-actions">
              <div className="sidebar-menu-wrap">
                <TooltipButton
                  type="button" className={`sidebar-toolbar-button ${sortOpen ? 'active' : ''}`} data-action="session-sort"
                  ariaLabel={t('nav.sortSessions')} tooltip={t('nav.sortSessions')} aria-haspopup="menu" aria-expanded={sortOpen}
                  onClick={event => { if (sortOpen) { closeMenus(); return; } placeMenu(event); menuTriggerRef.current = event.currentTarget; setSessionMenu(null); setProjectMenu(null); setSectionMenu(null); setSortOpen(true); }}
                >
                  <IconArrowUpDown size={14} />
                </TooltipButton>
              </div>
              <TooltipButton type="button" className="sidebar-toolbar-button" data-action="new-standalone-session" tooltip={t('nav.newTemporarySession')} ariaLabel={t('nav.newTemporarySession')} onClick={() => actions.createSession({ projectId: null }).then(focusComposer).catch(reportError)}>
                <IconNewSession size={14} />
              </TooltipButton>
            </div>
          </div>
          <div
            className="sidebar-session-group-body standalone"
            onScroll={() => { if (anyMenu) closeMenus(false); }}
            onContextMenu={event => { if ((event.target as Element).closest?.('[data-sidebar-session-row]')) return; event.preventDefault(); event.stopPropagation(); openSectionMenu('sessions', event.clientX, event.clientY); }}
          >
            {temporaryHistory.length > 0 ? renderSessionRows(temporaryHistory, { temporary: true }) : temporarySessions.length === 0 ? <div className="sidebar-session-empty">{t('nav.noTemporarySessions')}</div> : null}
          </div>
        </section>

        <div
          className="sidebar-list-toolbar" data-sidebar-section="projects"
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); openSectionMenu('projects', event.clientX, event.clientY); }}
          onPointerDown={event => { if (event.button === 2) event.preventDefault(); }}
        >
          <span className="sidebar-list-label">{t('nav.projects')}</span>
          <TooltipButton type="button" className="sidebar-toolbar-button" data-action="new-project" tooltip={t('nav.newProject')} ariaLabel={t('nav.newProject')} onClick={() => setCreateProject(true)}>
            <IconNewProject size={14} />
          </TooltipButton>
        </div>

        <div
          className="sidebar-session-groups min-h-0 flex-1 overflow-auto px-0.5"
          onScroll={() => { if (anyMenu) closeMenus(false); }}
          onContextMenu={event => { if ((event.target as Element).closest?.('[data-sidebar-session-row], [data-sidebar-project-group]')) return; event.preventDefault(); event.stopPropagation(); openSectionMenu('projects', event.clientX, event.clientY); }}
        >
          {projectEntries.length > 0 ? projectEntries.map(renderProjectGroup) : (
            <section className="sidebar-session-group" aria-labelledby="sidebar-project-group-label">
              <div className="sidebar-session-group-header">
                <button type="button" id="sidebar-project-group-label" className="sidebar-session-group-title" onClick={() => setCreateProject(true)}>
                  <IconFolder size={13} /><span>{t('project.open')}</span>
                </button>
              </div>
            </section>
          )}
        </div>

        <div className="sidebar-footer no-drag">
          <div className="footer-actions">
            <TooltipButton type="button" className={`footer-action ${page === 'settings' ? 'active' : ''}`} data-nav="settings" tooltip={t('nav.settings')} ariaLabel={t('nav.settings')} onClick={() => actions.setPage('settings')} aria-pressed={page === 'settings'}>
              <IconSettings size={14} aria-hidden />
            </TooltipButton>
          </div>
          <TooltipButton type="button" className="footer-build" data-nav="build" tooltip={buildTitle} ariaLabel={buildTitle} onClick={() => window.location.reload()}>
            <span className="footer-build-version">{build ? `v${build}` : t('nav.buildUnknown')}</span>
          </TooltipButton>
        </div>
      </div>
      {renderFloatingMenu()}
      {renameFor ? (
        <SidebarNameDialog
          value={renameFor.title} title={t('session.renameTitle')} description={t('session.renameDescription')} label={t('session.renameLabel')} hint={t('session.renameHint')}
          cancelLabel={t('session.renameCancel')} saveLabel={t('session.renameSave')} savingLabel={t('session.renameSaving')} maxLength={80}
          inputId="session-rename-input" dialogId="session-rename-dialog" onClose={() => setRenameFor(null)} onSave={title => actions.renameSession(renameFor.id, title)} onError={reportError}
        />
      ) : null}
      {editProjectFor ? (
        <SidebarNameDialog
          value={editProjectFor.name} title={t('project.editTitle')} description="" label={t('project.createNameLabel')}
          cancelLabel={t('project.editCancel')} saveLabel={t('project.editAction')} savingLabel={t('project.editSaving')} maxLength={60}
          inputId="project-edit-input" dialogId="project-edit-dialog" onClose={() => setEditProjectFor(null)} onSave={name => actions.renameProject(editProjectFor.id, name)} onError={reportError}
        />
      ) : null}
      {createProject ? (
        <SidebarNameDialog
          title={t('project.createTitle')} description="" label={t('project.createNameLabel')}
          cancelLabel={t('project.createCancel')} saveLabel={t('project.createAction')} savingLabel={t('project.createSaving')} maxLength={60}
          inputId="project-create-input" dialogId="project-create-dialog" onClose={() => setCreateProject(false)} onSave={name => actions.createProject(name)} onError={reportError}
        />
      ) : null}
      {deleteProjectFor ? (
        <SidebarProjectDeleteDialog
          project={{ name: deleteProjectFor.name, sessionCount: deleteProjectFor.sessions.length }}
          onClose={() => setDeleteProjectFor(null)}
          onConfirm={async () => { const name = deleteProjectFor.name; await actions.removeProject(deleteProjectFor.id); setDeleteProjectFor(null); toast(t('project.deleted', { name }), 'success'); }}
          onError={reportError}
        />
      ) : null}
    </aside>
  );
}
