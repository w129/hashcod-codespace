import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptsGateway, requiredGatewayToken } from './gateway-auth.ts';

function browser(meta = 'a'.repeat(32)) {
  let content = meta;
  globalThis.document = {querySelector: () => ({content})};
  globalThis.window = {location: {origin: 'https://hashcodcodespace.dev'}};
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({url, init}); return new Response('{}'); };
  return {calls, changeAccount: () => {content = 'b'.repeat(32);}};
}

test('all API fetches use a fixed document workspace and same-origin protected transport', async () => {
  const state = browser();
  const helper = await import('./workspace.ts?valid');
  state.changeAccount();
  await helper.workspaceFetch('/cloud-services/api/clouds/aws?account=111111111111', {
    method: 'POST', headers: {'Authorization': 'caller', 'x-floci-account-id': '111111111111'}, body: '{}',
    credentials: 'omit', cache: 'force-cache', redirect: 'follow',
  });
  const {url, init} = state.calls[0];
  assert.equal(url, '/cloud-services/api/clouds/aws');
  assert.equal(init.headers.get('X-Hashcod-Floci-Workspace'), 'a'.repeat(32));
  assert.equal(init.headers.get('X-Requested-With'), 'XMLHttpRequest');
  assert.equal(init.headers.has('Authorization'), false);
  assert.equal(init.headers.has('x-floci-account-id'), false);
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
});

test('download URLs carry only the bound workspace and preserve encoded object keys', async () => {
  browser();
  const helper = await import('./workspace.ts?download');
  const result = helper.workspaceDownloadUrl('/cloud-services/api/clouds/gcp/services/storage/resources/bucket/object?key=a%2Fb%20c&account=123456789012');
  const url = new URL(result, window.location.origin);
  assert.equal(url.searchParams.get('key'), 'a/b c');
  assert.equal(url.searchParams.get('workspace'), 'a'.repeat(32));
  assert.equal(url.searchParams.has('account'), false);
});

test('missing context and arbitrary destinations fail before a network call', async () => {
  const state = browser('');
  const helper = await import('./workspace.ts?invalid');
  for (const input of ['https://example.com/api/x', '/api/platform-auth', '/cloud-services/api/../assets/x', '/cloud-services/api/x']) {
    assert.throws(() => helper.workspaceFetch(input));
  }
  assert.equal(state.calls.length, 0);
});

test('private console accepts only its configured long bearer secret', () => {
  for (const token of [undefined, '', 'short', 'x'.repeat(513), 'a'.repeat(32) + '\n']) {
    assert.throws(() => requiredGatewayToken(token));
  }
  const token = requiredGatewayToken('a'.repeat(64));
  for (const value of ['', `Bearer ${'b'.repeat(64)}`, `Bearer ${token}extra`, `bearer ${token}`]) {
    assert.equal(acceptsGateway(new Request('http://console/api/health', {headers: {authorization: value}}), token), false);
  }
  assert.equal(acceptsGateway(new Request('http://console/assets/main.js', {headers: {authorization: `Bearer ${token}`}}), token), true);
});
