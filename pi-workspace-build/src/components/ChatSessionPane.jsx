// One conversation pane (PI-Desktop's SessionPane.tsx). The workspace keeps a single retained pane: the active session.
import React from 'react';
import { ChatTranscript } from './ChatTranscript';
import { useApp } from '../store';

export function SessionPane({ sessionId }) {
  const messages = useApp(s => s.sessions.find(x => x.id === sessionId)?.messages);
  return (
    <div className="session-pane" data-session-pane={sessionId} data-visible="true">
      <ChatTranscript sessionId={sessionId} messages={messages || []} />
    </div>
  );
}
