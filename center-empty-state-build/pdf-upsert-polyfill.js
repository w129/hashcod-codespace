// pdf.js 6 uses very recent JavaScript APIs (TC39 upsert, Uint8Array hex/base64, Math.sumPrecise, Promise.try). Electron 37 (the desktop edition) and older browsers lack some of them.
// This file runs in the page and is prepended to the pdf.js worker at build time, so both sides get the same fallbacks. Each one only defines what is missing.
(function (g) {
  for (const Collection of [g.Map, g.WeakMap]) {
    if (!Collection) continue;
    Collection.prototype.getOrInsert ??= function (key, value) { if (!this.has(key)) this.set(key, value); return this.get(key); };
    Collection.prototype.getOrInsertComputed ??= function (key, compute) { if (!this.has(key)) this.set(key, compute(key)); return this.get(key); };
  }
  const define = (target, name, value) => { if (!(name in target)) Object.defineProperty(target, name, { value, configurable: true, writable: true }); };
  const U8 = g.Uint8Array;
  define(U8.prototype, 'toHex', function () { let out = ''; for (let i = 0; i < this.length; i++) out += this[i].toString(16).padStart(2, '0'); return out; });
  define(U8, 'fromHex', function (text) { const s = String(text); if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new SyntaxError('Invalid hex string'); const out = new U8(s.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16); return out; });
  define(U8.prototype, 'toBase64', function (options) { let bin = ''; for (let i = 0; i < this.length; i++) bin += String.fromCharCode(this[i]); let b = g.btoa(bin); if (options && options.alphabet === 'base64url') b = b.replace(/\+/g, '-').replace(/\//g, '_'); if (options && options.omitPadding) b = b.replace(/=+$/, ''); return b; });
  define(U8, 'fromBase64', function (text, options) { let s = String(text).replace(/\s+/g, ''); if (options && options.alphabet === 'base64url') s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = g.atob(s), out = new U8(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; });
  define(g.Math, 'sumPrecise', function (values) {                      // Kahan–Babuška (Neumaier) summation: enough for glyph and table sizes
    let sum = 0, compensation = 0, any = false;
    for (const x of values) { any = true; const t = sum + x; compensation += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum; sum = t; }
    return any ? sum + compensation : -0;
  });
  define(g.Promise, 'try', function (fn, ...args) { return new Promise(resolve => resolve(fn(...args))); });
})(typeof globalThis !== 'undefined' ? globalThis : self);
