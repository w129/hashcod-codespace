// A user message row (PI-Desktop's features/chat/transcript/MessageRow.tsx, user branch). Editing, revisions and attachments have no equivalent here.
import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyButton } from './ChatTranscriptParts';

export const MessageRow = memo(function MessageRow({ id, text }: { id: string; text: string }) {
  const { t } = useTranslation();
  return (
    <div className="message-row user" data-minimap-id={id} data-message-id={id} data-row-role="user" role="article" aria-label={t('chat.userMessage')}>
      <div className="message-col">
        <div className="message-bubble">
          <div className="message-user-text selectable">{text}</div>
        </div>
        {text.trim() ? <div className="message-actions"><CopyButton text={text} label={t('chat.copy')} /></div> : null}
      </div>
    </div>
  );
});
