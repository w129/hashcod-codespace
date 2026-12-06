import { useCallback, useEffect, useRef, useState } from 'react';
import { POLICY_CONSENT_EVENT } from './policy-consent';

export const REQUESTS_CHANGED_EVENT = 'hashcod:requests-changed';
const POLL_MS = 20000;

// The visitor's own tokenization requests (GET /api/platform-requests). The server derives identity from
// the signed cookies; the browser never sends an id. Refreshes on a timer, on focus and after a submission.
function periodReady() {
  try {
    if (window.__hashcodPeriodActive === true) return true;
    const body = document.body;
    if (!body?.dataset) return false;
    if (body.dataset.hashcodPeriodExpired === '1' || body.dataset.hashcodPeriodRequired === '1') return false;
    return Boolean(body.dataset.hashcodPeriodExpiresAt);
  } catch { return false; }
}

export function useMyRequests() {
  const [state, setState] = useState({ status: 'loading', requests: [], quota: null });
  const busy = useRef(false);
  const denied = useRef(false);

  const load = useCallback(async () => {
    if (busy.current || denied.current || !periodReady()) return 0;
    busy.current = true;
    try {
      const response = await fetch('/api/platform-requests', { credentials: 'same-origin', cache: 'no-store' });
      let data = null;
      try { data = await response.json(); } catch { /* generic error below */ }
      if (response.status === 403) denied.current = true;
      if (response.ok && data?.ok && Array.isArray(data.requests)) setState({ status: 'ready', requests: data.requests, quota: data.quota || null });
      else setState(current => ({ ...current, status: response.status === 403 ? 'locked' : 'error' }));
      return response.status;
    } catch {
      setState(current => ({ ...current, status: 'error' }));
      return 0;
    } finally { busy.current = false; }
  }, []);

  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const retry = () => { denied.current = false; load(); };
    load();
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener(REQUESTS_CHANGED_EVENT, retry);
    window.addEventListener(POLICY_CONSENT_EVENT, retry);
    window.addEventListener('hashcod:platform-period-granted', retry);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
      window.removeEventListener(REQUESTS_CHANGED_EVENT, retry);
      window.removeEventListener(POLICY_CONSENT_EVENT, retry);
      window.removeEventListener('hashcod:platform-period-granted', retry);
    };
  }, [load]);

  return { ...state, reload: load };
}
