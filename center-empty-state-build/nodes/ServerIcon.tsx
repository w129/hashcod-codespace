import React from 'react';

// Hashcod servers: two stacked server units with their status lights (one ink, currentColor).
export default function ServerIcon({ className = 'hnd-icon' }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <rect x="3.5" y="4" width="17" height="6.5" rx="2" />
    <rect x="3.5" y="13.5" width="17" height="6.5" rx="2" />
    <path d="M7.5 7.25h.01M7.5 16.75h.01" strokeWidth="2.6" />
    <path d="M11 7.25h6M11 16.75h6" />
  </svg>;
}
