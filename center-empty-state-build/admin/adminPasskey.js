// Browser side of the administrator's second proof (admin-passkey-lib.php): WebAuthn calls and the per-action proof.
// Everything goes to /api/admin-device/* on the same origin; binary fields travel as base64url.
const BASE = '/api/admin-device/';
const enc = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dec = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

export async function adminDeviceCall(route, body = {}, headers = {}) {
  const response = await fetch(BASE + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e = new Error(data.error || 'No se pudo completar la operación.'); e.status = response.status; e.code = data.code; throw e; }
  return data;
}

const cancelled = e => e?.name === 'NotAllowedError' || e?.name === 'AbortError';
const explain = e => new Error(cancelled(e) ? 'No se usó la llave de hardware (se canceló o se agotó el tiempo).' : e?.name === 'InvalidStateError' ? 'Esa llave ya está registrada.' : e?.message || 'La llave de hardware no respondió.');

/** navigator.credentials.get for a challenge the server issued; returns the body the server expects. */
export async function passkeyAssert(options) {
  let credential;
  try {
    credential = await navigator.credentials.get({ publicKey: { challenge: dec(options.challenge), rpId: options.rpId, timeout: 120000, userVerification: 'required',
      allowCredentials: (options.allowCredentials || []).map(id => ({ type: 'public-key', id: dec(id) })) } });
  } catch (e) { throw explain(e); }
  return { token: options.token, id: enc(credential.rawId), clientDataJSON: enc(credential.response.clientDataJSON), authenticatorData: enc(credential.response.authenticatorData), signature: enc(credential.response.signature) };
}

/** Enrolls a new passkey (ES256, user verification required, the key stays in the authenticator). */
export async function registerPasskey(label) {
  const options = await adminDeviceCall('passkey-register-options');
  let credential;
  try {
    credential = await navigator.credentials.create({ publicKey: { challenge: dec(options.challenge), rp: options.rp, timeout: 120000, attestation: 'none',
      user: { id: dec(options.user.id), name: options.user.name, displayName: options.user.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      excludeCredentials: (options.excludeCredentials || []).map(id => ({ type: 'public-key', id: dec(id) })) } });
  } catch (e) { throw explain(e); }
  return adminDeviceCall('passkey-register', { token: options.token, label, clientDataJSON: enc(credential.response.clientDataJSON), attestationObject: enc(credential.response.attestationObject) });
}

/** A single-use token proving, with the passkey, that the administrator wants exactly this action on exactly this target. Null when not required. */
export async function actionProof(action, target) {
  const options = await adminDeviceCall('action-challenge', { action, target });
  if (!options.required) return null;
  return (await adminDeviceCall('action', await passkeyAssert(options))).actionToken;
}

/**
 * POST to a destructive admin route. If the server answers 428 (dual entry armed), asks the passkey for a proof of this exact
 * action and repeats the request with it. Returns the fetch Response of the final attempt.
 */
export async function fetchWithActionProof(url, body, action, target) {
  const send = token => fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Hashcod-Admin-Action': token } : {}) }, body: JSON.stringify(body) });
  const first = await send(null);
  if (first.status !== 428) return first;
  const token = await actionProof(action, target);
  return send(token);
}
