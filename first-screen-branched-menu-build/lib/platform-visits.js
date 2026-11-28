/*
 * jalco-ui's ActivityGraph demo pulls lib/github's fetchGitHubContributions(username) from a public
 * GitHub API. Hashcod has no such public ledger to read from, so this is its own equivalent: it
 * records that THIS browser just entered the platform and gets back that visitor's real daily
 * history in the same {date, count} shape ActivityGraph already expects.
 */
export async function recordPlatformVisit() {
  try {
    const response = await fetch('/api/platform-visits', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      // Tu zona horaria, para que «hoy» sea tu día y no el del servidor (UTC).
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
    });
    const data = await response.json();
    if (!response.ok || !data?.ok || !Array.isArray(data.entries)) return null;
    return data.entries;
  } catch {
    return null;
  }
}
