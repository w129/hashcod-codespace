export interface VerifyResult {
  ok: boolean;
  reason: 'ok' | 'proof' | 'key_not_in_did' | 'bad_signature_encoding' | 'signature_mismatch';
  fingerprint: string | null;
  verificationMethod: string | null;
  bytesCanonical?: boolean;
  number?: string;
  credential?: Record<string, unknown>;
}
export function jcs(value: unknown): string;
export function fingerprint(credential: Record<string, unknown>): string;
export function publicKeyFromMultikey(multibase: string): Buffer | null;
export function verifyCredential(credential: Record<string, unknown>, didDocument: Record<string, unknown>): VerifyResult;
export function verifyWebhook(input: { secret: string; body: string | Buffer; timestamp: string | number; signature: string; toleranceSeconds?: number; now?: number }): boolean;
export function verifyConstancia(number: string, options?: { base?: string; fetchImpl?: typeof fetch }): Promise<VerifyResult>;
