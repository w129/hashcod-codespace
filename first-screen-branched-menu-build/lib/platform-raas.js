/*
 * Reads the visitor's current-month RaaS summary (platform-raas-lib.php) without recording anything —
 * the actual billable clicks are recorded from ToolbookPanel.jsx (center-empty-state-build), a
 * different bundle; both talk to the same backend under the same visitor cookie.
 */
export async function fetchRaasSummary() {
  try {
    const response = await fetch('/api/platform-raas', {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    const data = await response.json();
    // Only a well-formed summary reaches the UI: a missing list or total must not break the first screen.
    if (!response.ok || !data?.ok || !Array.isArray(data.items) || !Number.isFinite(data.rate) || !Number.isFinite(data.totalUsd)) return null;
    return data;
  } catch {
    return null;
  }
}
