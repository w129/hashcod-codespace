// Port of PI-Desktop's workpanel/WorkPanel.tsx (same DOM/classes): tab strip + actions + body. Tabs here: Files (tree/viewer/editor) and Plan
// (the session's update_plan list). Browser/review/plugin/sub-agent tabs, tab reorder, resize and maximize have no equivalent and are not rendered.
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp, actions, activeSession, toast } from '../store';
import { TooltipButton, cx } from './ui';
import { IconDownload, IconFileText, IconListChecks, IconPlus } from './icons';
import { FilesTab, L, WorkTabEmpty } from './WorkPanelFiles';

const STATUS = { pendiente: 'pending', en_curso: 'in_progress', hecho: 'completed' };
const SYMBOL = { in_progress: '◐', cancelled: '⊘', pending: '○' };
const TABS = [{ id: 'files', Icon: IconFileText }, { id: 'plan', Icon: IconListChecks }];

function PlanTab() {
  const { t } = useTranslation();
  const plan = useApp(s => activeSession(s)?.plan || []);
  if (!plan.length) return <WorkTabEmpty icon={IconListChecks} title={L('Aún no hay plan', 'No plan yet')} />;
  return (
    <div className="todo-dock-list" role="list">
      {plan.map((item, index) => {
        const status = STATUS[item.status] || 'pending', label = t(`chat.todo.status.${status}`);
        return (
          <div className={`todo-dock-row todo-dock-row-${status}`} role="listitem" key={index}>
            <span className="todo-dock-row-symbol" role="img" aria-label={label} title={label}>{status === 'completed' ? '✓' : SYMBOL[status]}</span>
            <span className="todo-dock-row-content" title={item.text}>{item.text}</span>
          </div>
        );
      })}
    </div>
  );
}

export function WorkPanel() {
  const { t } = useTranslation();
  const tab = useApp(s => s.workPanelTab);
  const hasSession = useApp(s => !!s.activeSessionId);
  const [creating, setCreating] = useState(false);
  const importRef = useRef(null);
  const labels = { files: t('panel.tabs.file'), plan: t('plan.planning') };

  const importFiles = async event => {
    const picked = [...(event.target.files || [])];
    event.target.value = '';
    const entries = [];
    for (const file of picked) {
      try { entries.push({ path: file.name, text: await file.text() }); } catch (error) { toast(error.message, 'error'); }
    }
    if (entries.length) await actions.importFiles(entries).catch(error => toast(error.message, 'error'));
  };
  const tabId = id => `work-panel-tab-${id}`;

  return (
    <aside className="work-panel" style={{ '--work-panel-width': '420px' } as React.CSSProperties} data-testid="work-panel">
      <div className="work-panel-main">
        <header className="work-panel-header">
          <div className="work-panel-tab-strip-wrap">
            <div className="work-panel-tab-strip" role="tablist" aria-label={t('panel.tabsLabel')}>
              {TABS.map(({ id, Icon }) => {
                const selected = id === tab;
                return (
                  <div className={cx('work-panel-tab no-drag', selected && 'active')} data-work-panel-tab-id={id} key={id}>
                    <button type="button" role="tab" id={tabId(id)} aria-selected={selected} aria-controls={`work-panel-surface-${id}`} tabIndex={selected ? 0 : -1} className="work-panel-tab-button" title={labels[id]} onClick={() => actions.setWorkPanelTab(id)}>
                      <Icon size={14} />
                      <span className="work-panel-tab-label">{labels[id]}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          {tab === 'files' && hasSession ? (
            <div className="work-panel-actions no-drag">
              <input ref={importRef} type="file" multiple hidden onChange={importFiles} />
              <TooltipButton type="button" className="work-panel-new-tab" tooltip={L('Importar desde el dispositivo', 'Import from device')} ariaLabel={L('Importar desde el dispositivo', 'Import from device')} onClick={() => importRef.current?.click()}>
                <IconDownload size={16} />
              </TooltipButton>
              <TooltipButton type="button" className="work-panel-new-tab" tooltip={L('Nuevo archivo', 'New file')} ariaLabel={L('Nuevo archivo', 'New file')} aria-pressed={creating} onClick={() => { useApp.setState({ openFile: null }); setCreating(v => !v); }}>
                <IconPlus size={16} />
              </TooltipButton>
            </div>
          ) : null}
        </header>
        <div className="work-panel-body">
          <div id={`work-panel-surface-${tab}`} className="work-panel-tabpane" role="tabpanel" aria-labelledby={tabId(tab)}>
            {tab === 'plan' ? <PlanTab /> : <FilesTab creating={creating} onCreated={() => setCreating(false)} />}
          </div>
        </div>
      </div>
    </aside>
  );
}
