// Client of the OPTIONAL server extension (server/container_network_studio) of a local JupyterLab. Every call goes through
// Jupyter's own ServerConnection (its authentication token and XSRF header); in the hosted JupyterLite there is no server and the
// tools never call this (runtimeDetector reports local mode first).
import { URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

export async function api<T>(path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const settings = ServerConnection.makeSettings();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await ServerConnection.makeRequest(URLExt.join(settings.baseUrl, 'cns', 'api', path), { ...init, signal: ctrl.signal }, settings);
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError((body as { error?: string }).error || `HTTP ${r.status}`, r.status);
    return body as T;
  } finally { clearTimeout(t); }
}
export const apiJson = <T>(path: string, data: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(data) });
