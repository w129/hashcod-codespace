// Same-origin API of the builder (PHP facade → Edge Function → platform database). Errors carry `status`, `code` and `storage` (quota numbers on 402).
export async function api(action, body = {}) {
  const response = await fetch('/api/hashcod-builder', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action, ...body }),
  });
  let data = {}; try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la operación.'), { status: response.status, code: data.code, storage: data.storage });
  return data;
}
export async function storageStatus() {
  const response = await fetch('/api/hashcod-shared-storage', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  return response.ok && data.ok ? data : null;
}
export async function unlockStorage(biscuit) {
  const response = await fetch('/api/hashcod-shared-storage', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action: 'unlock', biscuit }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo desbloquear.');
  return data;
}
