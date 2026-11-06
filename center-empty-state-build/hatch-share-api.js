export function slugify(value) {
  return (value || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '') || 'code';
}

export async function callShareApi(body, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 35000);
  try {
    const response = await fetch('/api/hatch-share', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    });
    let data = {};
    try { data = await response.json(); } catch { /* handled as an unsuccessful result */ }
    return { ok: response.ok && data.ok === true, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'No se pudo confirmar el enlace. Comprueba la conexión y vuelve a intentarlo.' } };
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
}
