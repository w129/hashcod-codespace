// IPv4 / IPv6 address arithmetic for the studio. Parsing and formatting are done by ipaddr.js (MIT, the library the npm ecosystem
// uses for this); ranges are computed with BigInt so IPv6 /64 pools are exact. Pure functions: covered by tests/unit.
import * as ipaddr from 'ipaddr.js';

export type Family = 4 | 6;
export interface Address { family: Family; value: bigint; text: string; }
export interface Cidr {
  family: Family;
  prefix: number;
  network: bigint;
  last: bigint;          // last address of the block (IPv4 broadcast)
  size: bigint;          // number of addresses in the block
  text: string;          // canonical "network/prefix"
  hostBitsSet: boolean;  // the input had bits set after the prefix (e.g. 10.0.0.5/24)
}

const BITS: Record<Family, number> = { 4: 32, 6: 128 };

function toBig(bytes: number[]): bigint { return bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n); }
function fromBig(value: bigint, family: Family): string {
  const n = family === 4 ? 4 : 16, bytes: number[] = [];
  for (let i = n - 1; i >= 0; i--) bytes.push(Number((value >> BigInt(i * 8)) & 0xffn));
  return ipaddr.fromByteArray(bytes).toString();
}

/** A literal IPv4 or IPv6 address (no zone, no CIDR). IPv4-mapped IPv6 stays IPv6, like the kernel shows it. */
export function parseIP(input: string): Address | null {
  const s = String(input ?? '').trim();
  if (!s || s.includes('/') || s.includes('%')) return null;
  if (ipaddr.IPv4.isValidFourPartDecimal(s)) {
    const a = ipaddr.IPv4.parse(s);
    return { family: 4, value: toBig(a.toByteArray()), text: a.toString() };
  }
  if (!ipaddr.IPv6.isValid(s) || s.includes('.') && !/^[0-9a-f:]+:\d+\.\d+\.\d+\.\d+$/i.test(s)) return null;
  const a = ipaddr.IPv6.parse(s);
  return { family: 6, value: toBig(a.toByteArray()), text: a.toString() };
}

export function formatIP(value: bigint, family: Family): string { return fromBig(value, family); }

/** "10.0.0.0/24" or "fd00::/64". */
export function parseCIDR(input: string): Cidr | null {
  const s = String(input ?? '').trim();
  const m = /^(.+)\/(\d{1,3})$/.exec(s);
  if (!m) return null;
  const ip = parseIP(m[1]);
  if (!ip) return null;
  const prefix = Number(m[2]);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > BITS[ip.family]) return null;
  const host = BITS[ip.family] - prefix;
  const mask = ((1n << BigInt(BITS[ip.family])) - 1n) ^ ((1n << BigInt(host)) - 1n);
  const network = ip.value & mask, size = 1n << BigInt(host);
  return { family: ip.family, prefix, network, last: network + size - 1n, size, text: `${fromBig(network, ip.family)}/${prefix}`, hostBitsSet: network !== ip.value };
}

export function cidrContains(c: Cidr, a: Address): boolean { return c.family === a.family && a.value >= c.network && a.value <= c.last; }
export function cidrOverlaps(a: Cidr, b: Cidr): boolean { return a.family === b.family && a.network <= b.last && b.network <= a.last; }

/**
 * Addresses host-local can hand out in a subnet when no range is given: from network+1 to the last address before the IPv4
 * broadcast (for IPv6, up to the last address). The gateway (network+1 by default) is then skipped by the allocator itself.
 * /31, /32, /127 and /128 have no usable range for host-local (its Canonicalize rejects networks smaller than /30 for IPv4).
 */
export function usableRange(c: Cidr): { first: bigint; last: bigint; count: bigint } | null {
  const host = BITS[c.family] - c.prefix;
  if (c.family === 4 && host < 2 || c.family === 6 && host < 2) return null;
  const first = c.network + 1n, last = c.family === 4 ? c.last - 1n : c.last;
  return { first, last, count: last - first + 1n };
}

/** Splits a block into sub-blocks of `prefix` (at most `limit` of them). */
export function splitCIDR(c: Cidr, prefix: number, limit = 256): Cidr[] {
  if (prefix < c.prefix || prefix > BITS[c.family]) return [];
  const step = 1n << BigInt(BITS[c.family] - prefix), out: Cidr[] = [];
  for (let n = c.network; n <= c.last && out.length < limit; n += step) out.push(parseCIDR(`${fromBig(n, c.family)}/${prefix}`)!);
  return out;
}

/** Human count: "254", "1.8e19". */
export function countText(n: bigint): string { return n < 1_000_000_000n ? n.toLocaleString('es') : Number(n).toExponential(2).replace('e+', 'e'); }

export function isMulticast(a: Address): boolean { return a.family === 4 ? (a.value >> 28n) === 0xen : (a.value >> 120n) === 0xffn; }
export function isLoopback(a: Address): boolean { return a.family === 4 ? (a.value >> 24n) === 127n : a.value === 1n; }
export function isUnspecified(a: Address): boolean { return a.value === 0n; }

/** A MAC address in the forms the plugins accept (net.ParseMAC: 6-byte, colon or hyphen separated). */
export function isMAC(s: string): boolean { return /^([0-9a-f]{2}([:-])){5}[0-9a-f]{2}$/i.test(String(s)) && new Set(String(s).match(/[:-]/g)).size === 1; }

/** Linux interface names: 1–15 bytes, no '/', no whitespace, not "." or "..". */
export function isIfName(s: string): boolean { return typeof s === 'string' && s.length > 0 && s.length <= 15 && !/[\s/:]/.test(s) && s !== '.' && s !== '..'; }
