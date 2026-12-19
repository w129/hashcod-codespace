// Plan dock above the composer (PI-Desktop's TodoDock.tsx), fed by the active session's `plan` (update_plan items).
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui';
import { IconCheck, IconChevronDown, IconChevronUp } from './icons';
import { activeSession, useApp } from '../store';

const STATUS = { pendiente: 'pending', en_curso: 'in_progress', hecho: 'completed' };
const symbol = status => (status === 'in_progress' ? '◐' : '○');

export function TodoDock() {
  const { t } = useTranslation();
  const session = useApp(s => activeSession(s));
  const [expanded, setExpanded] = useState(false);
  const sessionId = session?.id;
  useEffect(() => { setExpanded(false); }, [sessionId]);
  const todos = (session?.plan || []).map(item => ({ content: item.text, status: STATUS[item.status] || 'pending' }));
  if (!todos.length) return null;
  const completed = todos.filter(todo => todo.status === 'completed').length, total = todos.length;
  const current = todos.find(todo => todo.status === 'in_progress'), finished = completed === total;
  const statusLabel = finished ? t('chat.todo.completed', { completed, total }) : current ? t('chat.todo.current', { completed, total, content: current.content }) : t('chat.todo.progress', { completed, total });
  return (
    <div className={`todo-dock${expanded ? ' is-expanded' : ''}`}>
      <Button type="button" variant="ghost" className="todo-dock-header" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        <span className="todo-dock-header-symbol" aria-hidden>{finished ? '✓' : '◐'}</span>
        <span className="todo-dock-header-text">{statusLabel}</span>
        {expanded ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
      </Button>
      <div className="todo-dock-content" aria-hidden={!expanded}>
        <div className="todo-dock-clip">
          <div className="todo-dock-list" role="list" tabIndex={expanded ? 0 : -1}>
            {todos.map((todo, index) => {
              const label = t(`chat.todo.status.${todo.status}`);
              return (
                <div key={`${index}:${todo.content}`} className={`todo-dock-row todo-dock-row-${todo.status}`} role="listitem">
                  <span className="todo-dock-row-symbol" role="img" aria-label={label} title={label}>{todo.status === 'completed' ? <IconCheck size={13} aria-hidden /> : symbol(todo.status)}</span>
                  <span className="todo-dock-row-content" title={todo.content}>{todo.content}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
