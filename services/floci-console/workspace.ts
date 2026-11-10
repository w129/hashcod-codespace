// Read once per document: switching the Hashcod account cannot retarget old forms.
const workspace = document.querySelector<HTMLMetaElement>('meta[name="hashcod-floci-workspace"]')?.content ?? '';

export function workspaceId(): string {
  if (!/^[a-f0-9]{32}$/.test(workspace)) throw new Error('Reabre Cloud Services para verificar tu entorno.');
  return workspace;
}

function checkedUrl(input: string): URL {
  const url = new URL(input, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/cloud-services/api/')) {
    throw new Error('La solicitud no pertenece a Cloud Services.');
  }
  url.searchParams.delete('account');
  return url;
}

export function workspaceDownloadUrl(input: string): string {
  const url = checkedUrl(input);
  url.searchParams.set('workspace', workspaceId());
  return `${url.pathname}${url.search}${url.hash}`;
}

export function workspaceFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = checkedUrl(input);
  const headers = new Headers(init.headers);
  headers.delete('Authorization');
  headers.delete('x-floci-account-id');
  headers.set('X-Hashcod-Floci-Workspace', workspaceId());
  headers.set('X-Requested-With', 'XMLHttpRequest');
  return fetch(`${url.pathname}${url.search}`, {
    ...init, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  });
}
