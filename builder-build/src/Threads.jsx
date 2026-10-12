import React, { useState } from 'react';

// Comment threads shared by the editor (owner) and the public review page: plain text only (React escapes it), @mentions are highlighted.
export const when = iso => { try { return new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };
export function Mention({ text }) {
  return <>{String(text).split(/(@[\p{L}\p{N}_.-]{1,30})/u).map((part, i) => (i % 2 ? <mark key={i} className="hbd-mention">{part}</mark> : part))}</>;
}
export function threadsOf(comments) {
  const replies = new Map();
  for (const c of comments) if (c.parent) { if (!replies.has(c.parent)) replies.set(c.parent, []); replies.get(c.parent).push(c); }
  return comments.filter(c => !c.parent).map(c => ({ ...c, replies: replies.get(c.id) ?? [] }));
}
function ReplyBox({ onReply }) {
  const [text, setText] = useState('');
  return <form className="hbd-reply-box" onSubmit={e => { e.preventDefault(); if (text.trim()) { onReply(text.trim()); setText(''); } }}>
    <input type="text" maxLength={500} placeholder="Responder…" aria-label="Responder" value={text} onChange={e => setText(e.target.value)} />
    <button type="submit" disabled={!text.trim()}>Responder</button>
  </form>;
}
/** One thread: the comment, its replies, optional action buttons and an optional reply box. `name(c)` gives the author label shown. */
export function Thread({ thread, name, where, actions, onReply }) {
  const line = (c, reply) => <div className={reply ? 'hbd-c hbd-reply' : 'hbd-c'} key={c.id}><div><strong>{name(c)}</strong> <small>{when(c.at)}</small></div><p><Mention text={c.body} /></p></div>;
  return <li className="hbd-thread" data-done={thread.done ? 'true' : undefined}>
    {where && <small className="hbd-where">{where}</small>}
    {line(thread, false)}{thread.replies.map(r => line(r, true))}
    {actions && <div className="hbd-thread-actions">{actions}</div>}
    {onReply && <ReplyBox onReply={onReply} />}
  </li>;
}
