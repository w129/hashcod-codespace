// The platform's PHP is the only intended caller of this function. When HASHCOD_GATEWAY_SECRET is set (Supabase › Edge Functions › Secrets), every action
// but `health` must carry the same value in `X-Hashcod-Gateway`, which PHP adds from HASHCOD_EDGE_GATEWAY_SECRET. Without the secret nothing changes, so
// it can be deployed first and switched on afterwards. Constant-time comparison; a different length is rejected at once (the length is not secret).
export function gatewayAllowed(provided: string | null, secret: string | undefined): boolean {
  if (!secret) return true;
  if (!provided || provided.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= provided.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}
