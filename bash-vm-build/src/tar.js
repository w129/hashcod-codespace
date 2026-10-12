// Minimal ustar reader/writer: moves whole folders between the user's computer and the VM as one archive.
const enc = new TextEncoder(), dec = new TextDecoder();
const field = (buf, offset, length, text) => { const bytes = enc.encode(text); buf.set(bytes.subarray(0, length), offset); };
const octal = (buf, offset, length, value) => field(buf, offset, length, value.toString(8).padStart(length - 1, '0') + '\0');

function splitName(path) {
  if (enc.encode(path).length <= 100) return ['', path];
  const at = path.lastIndexOf('/', 155 + 100);
  const prefix = path.slice(0, at), name = path.slice(at + 1);
  return at > 0 && enc.encode(prefix).length <= 155 && enc.encode(name).length <= 100 ? [prefix, name] : null;
}

/** entries: [{ path: 'dir/file.txt', data: Uint8Array }] → Uint8Array (ustar). Paths that do not fit ustar are skipped and returned in `skipped`. */
export function makeTar(entries) {
  const chunks = [], skipped = [];
  for (const { path, data } of entries) {
    const names = splitName(path);
    if (!names) { skipped.push(path); continue; }
    const header = new Uint8Array(512);
    field(header, 0, 100, names[1]); octal(header, 100, 8, 0o644); octal(header, 108, 8, 0); octal(header, 116, 8, 0); octal(header, 124, 12, data.length); octal(header, 136, 12, Math.floor(Date.now() / 1000));
    header.fill(0x20, 148, 156); header[156] = 0x30; field(header, 257, 6, 'ustar\0'); field(header, 263, 2, '00'); field(header, 345, 155, names[0]);
    let sum = 0; for (const b of header) sum += b;
    field(header, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
    chunks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  chunks.push(new Uint8Array(1024));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; }
  return { tar: out, skipped };
}

/** → [{ path, dir: boolean, data: Uint8Array }] for regular files and directories (links and specials are ignored). */
export function parseTar(bytes) {
  const out = []; let at = 0;
  const text = (o, n) => dec.decode(bytes.subarray(at + o, at + o + n)).replace(/\0.*$/s, '');
  while (at + 512 <= bytes.length) {
    if (bytes.subarray(at, at + 512).every(b => b === 0)) break;
    const name = text(0, 100), prefix = text(345, 155), size = parseInt(text(124, 12).trim() || '0', 8), type = String.fromCharCode(bytes[at + 156] || 0x30);
    const path = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '').replace(/\/+$/, '');
    at += 512;
    if (path && (type === '0' || type === '\0')) out.push({ path, dir: false, data: bytes.slice(at, at + size) });
    else if (path && type === '5') out.push({ path, dir: true, data: new Uint8Array(0) });
    at += Math.ceil(size / 512) * 512;
  }
  return out;
}
