// ZIP de los archivos abiertos del editor, sin dependencias: formato «stored» (sin compresión, el texto de código pesa poco), CRC-32 y
// nombres en UTF-8 (bit 11), que abren Windows, macOS, Linux y cualquier descompresor.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

const cleanPath = name => String(name).replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..').join('/');

/**
 * files: [{name, doc}] → Blob application/zip. Nombres repetidos reciben un sufijo para no pisarse. folders: rutas de carpetas que
 * deben quedar aunque estén vacías (entrada de directorio «ruta/», atributo MS-DOS 0x10).
 */
export function makeZip(files, when = new Date(), folders = []) {
  const enc = new TextEncoder(), parts = [], central = [], seen = new Map();
  const { time, date } = dosTime(when);
  const entries = [...folders.map(cleanPath).filter(Boolean).map(d => ({ name: `${d}/`, doc: '', dir: true })), ...files];
  let offset = 0;
  for (const f of entries) {
    let name = f.dir ? f.name : cleanPath(f.name) || 'archivo.txt';
    const n = seen.get(name) || 0; seen.set(name, n + 1);
    if (n && f.dir) continue;
    if (n) name = name.replace(/(\.[^./]*)?$/, m => ` (${n + 1})${m}`);
    const nameBytes = enc.encode(name), data = enc.encode(f.doc), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, time, true); local.setUint16(12, date, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, time, true); cen.setUint16(14, date, true); cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true); cen.setUint16(28, nameBytes.length, true); cen.setUint32(38, f.dir ? 0x10 : 0, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  const count = central.length / 2;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
