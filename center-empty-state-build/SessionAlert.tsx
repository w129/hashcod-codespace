import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2 } from 'lucide-react';
import './session-alert.css';

const POLL_MS = 15000;
const VISIBLE_MS = 2000;
const SEEN_KEY = 'hashcodLastLoginSeen';

// shadcn/ui's Alert/AlertTitle/AlertDescription, ported verbatim in structure (icon + title + description
// grid, default variant) to this project's plain CSS. Shown at the top of the screen for exactly 2
// seconds whenever this signed-in account is logged into from a different window — detected by polling
// /api/platform-auth?action=session, which now carries lastLoginAt (platform-session-alert-lib.php): a
// marker written on every successful sign-in, independent of which window did it.
export default function SessionAlert() {
  const [visible, setVisible] = useState(false);
  const seen = useRef(null);
  const hideTimer = useRef(null);

  useEffect(() => {
    try { seen.current = Number(sessionStorage.getItem(SEEN_KEY)) || null; } catch { seen.current = null; }

    let live = true;
    const poll = async () => {
      try {
        const response = await fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        const data = await response.json();
        if (!live || !response.ok || !data?.ok || !data.signedIn || !Number.isFinite(data.lastLoginAt)) return;
        if (seen.current === null) {
          // First poll since this window loaded: this is the baseline (likely this very window's own
          // login), never the trigger for an alert.
          seen.current = data.lastLoginAt;
          try { sessionStorage.setItem(SEEN_KEY, String(data.lastLoginAt)); } catch { /* ignore */ }
          return;
        }
        if (data.lastLoginAt > seen.current) {
          seen.current = data.lastLoginAt;
          try { sessionStorage.setItem(SEEN_KEY, String(data.lastLoginAt)); } catch { /* ignore */ }
          setVisible(true);
          window.clearTimeout(hideTimer.current);
          hideTimer.current = window.setTimeout(() => setVisible(false), VISIBLE_MS);
        }
      } catch { /* a missed poll just tries again next interval */ }
    };

    poll();
    // only while the tab is visible, and once more on coming back: a hidden tab must not keep the server awake (Railway Serverless)
    const interval = window.setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; window.clearInterval(interval); window.clearTimeout(hideTimer.current); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  if (!visible) return null;
  return createPortal(
    <div className="session-alert-stage" aria-live="polite">
      <div role="alert" className="session-alert">
        <CheckCircle2 className="session-alert-icon" aria-hidden="true" />
        <div className="session-alert-title">Se accedió a tu cuenta desde otra ventana</div>
        <div className="session-alert-description">Alguien inició sesión en tu cuenta de Hashcod desde un navegador o dispositivo distinto a este.</div>
      </div>
    </div>,
    document.body
  );
}
