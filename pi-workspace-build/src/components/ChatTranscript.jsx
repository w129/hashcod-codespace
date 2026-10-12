// The transcript (PI-Desktop's ChatTranscript.tsx): thread-wrap > thread-scroll > thread-content with persisted session.messages
// followed by the store's streaming `live` items, the pending permission card, the runtime status lane and the jump-to-latest button.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../store';
import { TooltipButton } from './ui';
import { IconArrowDown } from './icons';
import { buildEntries } from './ChatModel';
import { MessageRow } from './MessageRow';
import { AssistantTurn } from './MessageAssistantTurn';
import { PermissionCard } from './PermissionCard';
import { PlanningIndicator, WorkingIndicator } from './ChatTranscriptParts';

const NEAR_BOTTOM = 80;

export function ChatTranscript({ sessionId, messages }) {
  const { t } = useTranslation();
  const live = useApp(s => s.live), running = useApp(s => s.running === sessionId), mode = useApp(s => s.mode);
  const pending = useApp(s => (running ? s.pendingPermission : null)), approval = useApp(s => s.planApproval === sessionId);
  const scrollRef = useRef(null), followRef = useRef(true), startRef = useRef(Date.now());
  const [showJump, setShowJump] = useState(false);
  if (!running) startRef.current = Date.now();
  const entries = useMemo(() => {
    const list = buildEntries(messages, running ? live : []);
    const tail = list[list.length - 1];
    if (tail?.kind === 'turn' && tail.live) tail.startedAt = startRef.current;
    return list;
  }, [messages, live, running]);

  const toBottom = () => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(() => { followRef.current = true; setShowJump(false); toBottom(); }, [sessionId]);
  useLayoutEffect(() => { if (followRef.current) toBottom(); }, [entries, pending, running]);
  useEffect(() => {
    const el = scrollRef.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => { if (followRef.current) toBottom(); });
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const onScroll = () => {
    const el = scrollRef.current, near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    followRef.current = near; setShowJump(!near);
  };
  const lastTurn = entries.length ? entries[entries.length - 1] : null;
  const showStatus = running && !pending && !approval;

  return (
    <div className="thread-wrap">
      <div className="thread-scroll" ref={scrollRef} data-scroll-owner="transcript" onScroll={onScroll} role="log" aria-live="polite">
        <div className="thread-content">
          {entries.map(entry => (entry.kind === 'user'
            ? <MessageRow key={entry.id} id={entry.id} text={entry.text} />
            : <AssistantTurn key={entry.id} turn={entry} isActive={running && entry === lastTurn && entry.live} />))}
          {pending ? <PermissionCard key={pending.call.id} call={pending.call} /> : null}
          {running ? (
            <div className="transcript-runtime-status">
              {showStatus && mode === 'plan' ? <PlanningIndicator /> : null}
              {showStatus && mode !== 'plan' ? <WorkingIndicator startedAt={startRef.current} /> : null}
            </div>
          ) : null}
        </div>
      </div>
      {showJump ? (
        <TooltipButton className="jump-latest-btn" ariaLabel={t('chat.scrollToBottom')} tooltip={t('chat.scrollToBottom')} onClick={() => { followRef.current = true; toBottom(); setShowJump(false); }}>
          <IconArrowDown size={14} />
        </TooltipButton>
      ) : null}
    </div>
  );
}
