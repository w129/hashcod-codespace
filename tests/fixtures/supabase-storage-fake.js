// Supabase Storage simulado para las pruebas del buzón (tests/security/test-inbox.php). Solo lo que usa inbox-lib.php:
// buckets (GET/POST), objetos (POST/GET), borrado por lista (DELETE {prefixes}) y listado por prefijo (POST object/list).
// Exige la clave de servicio en apikey y Authorization. Uso: node tests/fixtures/supabase-storage-fake.js <puerto> <clave>
const http = require('http');
const [port, key] = [Number(process.argv[2] || 54400), process.argv[3] || 'service-test'];
const buckets = new Set();
const objects = new Map();   // "bucket/ruta" → { body: Buffer, at }
const json = (r, code, v) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(v)); };
http.createServer((q, r) => {
  const chunks = []; q.on('data', c => chunks.push(c));
  q.on('end', () => {
    const body = Buffer.concat(chunks);
    if (q.headers.apikey !== key || q.headers.authorization !== 'Bearer ' + key) return json(r, 401, { message: 'invalid key' });
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    let m;
    if (u === '/__dump') return json(r, 200, { buckets: [...buckets], objects: [...objects].map(([k, v]) => ({ k, size: v.body.length, head: v.body.subarray(0, 5).toString() })) });
    if ((m = u.match(/^\/storage\/v1\/bucket\/(.+)$/)) && q.method === 'GET') return buckets.has(m[1]) ? json(r, 200, { id: m[1] }) : json(r, 404, { message: 'Bucket not found' });
    if (u === '/storage/v1/bucket' && q.method === 'POST') { const b = JSON.parse(body); if (b.public !== false) return json(r, 400, { message: 'must be private' }); if (buckets.has(b.id)) return json(r, 409, { message: 'already exists' }); buckets.add(b.id); return json(r, 200, { name: b.id }); }
    if ((m = u.match(/^\/storage\/v1\/object\/list\/([^/]+)$/)) && q.method === 'POST') {
      const { prefix } = JSON.parse(body); const out = [];
      for (const [k] of objects) if (k.startsWith(m[1] + '/' + prefix)) out.push({ name: k.slice((m[1] + '/' + prefix).length) });
      return json(r, 200, out);
    }
    if ((m = u.match(/^\/storage\/v1\/object\/([^/]+)$/)) && q.method === 'DELETE') { for (const p of JSON.parse(body).prefixes || []) objects.delete(m[1] + '/' + p); return json(r, 200, []); }
    if ((m = u.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/))) {
      if (!buckets.has(m[1])) return json(r, 404, { message: 'Bucket not found' });
      const k = m[1] + '/' + m[2];
      if (q.method === 'POST' || q.method === 'PUT') { objects.set(k, { body, at: Date.now() }); return json(r, 200, { Key: k }); }
      if (q.method === 'GET') { const o = objects.get(k); if (!o) return json(r, 404, { message: 'Object not found' }); r.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return r.end(o.body); }
    }
    json(r, 404, { message: 'not found' });
  });
}).listen(port, '127.0.0.1');
