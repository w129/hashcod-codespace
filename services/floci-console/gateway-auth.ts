import { timingSafeEqual } from 'node:crypto';

export function requiredGatewayToken(token: string | undefined): string {
  if (!token || token.length < 32 || token.length > 512 || /[^\x21-\x7e]/.test(token)) {
    throw new Error('HASHCOD_FLOCI_GATEWAY_TOKEN must contain 32-512 printable ASCII characters.');
  }
  return token;
}

export function acceptsGateway(request: Request, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
