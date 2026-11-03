import { useSyncExternalStore } from 'react';

// One view of a server-confirmed entitlement for the entire workspace. Loading is not "free".
const listeners = new Set();
let snapshot, clock, expiryTimer;
function bootstrap() {
  const data = document.body.dataset, now = Number(data.hashcodPeriodNow), expiresAt = Number(data.hashcodProExpiresAt);
  if (data.hashcodPeriodExpired !== '1' && Number.isFinite(now) && now > 0 && Number(data.hashcodPeriodExpiresAt) > now) {
    clock = { now, at: performance.now() };
    if (Number.isFinite(expiresAt) && expiresAt > now) return Object.freeze({ pro: true, trial: false, pending: false, expiresAt });
    if (['0', '1'].includes(data.hashcodTrialActive)) return Object.freeze({ pro: false, trial: data.hashcodTrialActive === '1', pending: false, expiresAt: 0 });
  }
  return Object.freeze({ pro: false, trial: false, pending: true, expiresAt: 0 });
}
export function getSubscriptionSnapshot() { if (!snapshot) snapshot = bootstrap(); return snapshot; }
export function validateSubscription(detail) {
  if (!detail || !['pro', 'free'].includes(detail.tier) || !Number.isFinite(detail.serverNow) || detail.serverNow <= 0 || detail.tier === 'pro' && (!Number.isFinite(detail.expiresAt) || detail.expiresAt < 0)) throw new Error('No se pudo verificar la suscripción. Intenta de nuevo.');
  return detail;
}
function notify(next) {
  const previous = getSubscriptionSnapshot();
  if (Object.keys(next).every(key => next[key] === previous[key])) return;
  snapshot = Object.freeze(next); for (const listener of listeners) listener();
}
function scheduleExpiry() {
  clearTimeout(expiryTimer); const current = getSubscriptionSnapshot();
  if (!listeners.size || !current.pro || !clock) return;
  const delay = (current.expiresAt - clock.now - (performance.now() - clock.at) / 1000) * 1000;
  expiryTimer = setTimeout(() => {
    if (delay > 2147483647) { scheduleExpiry(); return; }
    notify({ pro: false, trial: false, pending: false, expiresAt: 0 });
    window.dispatchEvent(new Event('hashcod:subscription-refresh'));
  }, Math.max(0, Math.min(delay, 2147483647)));
}
export function publishSubscription(detail) {
  validateSubscription(detail); getSubscriptionSnapshot();
  const pro = detail.tier === 'pro' && detail.expiresAt > detail.serverNow;
  clock = { now: detail.serverNow, at: performance.now() };
  notify({ pro, trial: !pro && detail.trial?.active === true, pending: false, expiresAt: pro ? detail.expiresAt : 0 }); scheduleExpiry();
}
function subscribe(listener) { listeners.add(listener); scheduleExpiry(); return () => { listeners.delete(listener); if (!listeners.size) clearTimeout(expiryTimer); }; }
export function useSubscriptionAccess() { return useSyncExternalStore(subscribe, getSubscriptionSnapshot, getSubscriptionSnapshot); }
