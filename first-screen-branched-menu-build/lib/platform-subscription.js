/*
 * Reads whether this browser currently has Hashcod Pro (a real subscription) or is inside the free
 * trial month, for the "Prueba"/"Suscripción" badge next to Inicio. Same endpoint PlatformPeriod
 * (center-empty-state-build) itself polls; this is a separate, independent read from a different
 * bundle, not a shared state.
 */
export async function fetchSubscriptionStatus() {
  try {
    const response = await fetch('/api/platform-period', {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    const data = await response.json();
    if (!response.ok || !data?.ok) return null;
    const sub = data.subscription || {};
    const now = Number.isFinite(data.serverNow) ? data.serverNow : Date.now() / 1000;
    const pro = sub.tier === 'pro' && Number.isFinite(sub.expiresAt) && sub.expiresAt > now;
    const guest = !pro && sub.guest?.active === true;
    const trial = !pro && !guest && sub.trial?.active === true;
    return { pro, trial, guest };
  } catch {
    return null;
  }
}
