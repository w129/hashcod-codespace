import React from 'react';

// Icon for the Instalador APK Toolbook tool: a phone outline with a download arrow, for installing
// this platform's own Android apps (TwinDesk and whatever else gets added to app-installer-lib.php).
export default function AppInstallerIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="M7 1.5A2.5 2.5 0 0 0 4.5 4v16A2.5 2.5 0 0 0 7 22.5h10a2.5 2.5 0 0 0 2.5-2.5v-6.75a.75.75 0 0 0-1.5 0V18H6V5h11v1.75a.75.75 0 0 0 1.5 0V4A2.5 2.5 0 0 0 17 1.5H7Zm2.5 18a1 1 0 0 1 1-1h3a1 1 0 1 1 0 2h-3a1 1 0 0 1-1-1ZM17.25 2a.75.75 0 0 1 .75.75v4.19l1.22-1.22a.75.75 0 1 1 1.06 1.06l-2.5 2.5a.75.75 0 0 1-1.06 0l-2.5-2.5a.75.75 0 1 1 1.06-1.06l1.22 1.22V2.75a.75.75 0 0 1 .75-.75Z" />
  </svg>;
}
