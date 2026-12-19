import React from 'react';

// Icon of the eighth Toolbook tool (Constructor visual): a page with header, hero block and two cards (stroke uses currentColor).
export default function BuilderIcon() {
  return <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="6" y="7" width="36" height="34" rx="5" />
    <path d="M6 15h36" />
    <rect x="11" y="20" width="26" height="8" rx="2" />
    <rect x="11" y="32" width="11" height="5" rx="1.5" />
    <rect x="26" y="32" width="11" height="5" rx="1.5" />
    <circle cx="10.5" cy="11" r=".6" fill="currentColor" /><circle cx="14.5" cy="11" r=".6" fill="currentColor" />
  </svg>;
}
