<?php
declare(strict_types=1);
/**
 * Public developer guide (/integraciones): batch verification API, signed JSON-LD, webhooks (format, headers and
 * signature checks in Node, Python and PHP) and hcod verify. Static content; the issuer domain is filled in.
 * Served by constanciaServePublic() under the same strict CSP as the verification pages.
 */
function constanciaIntegrationsPage(string $domain): string {
    $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $base = 'https://' . $domain;
    require_once __DIR__ . '/constancia-sdk.php';
    $sdk = constanciaSdkVersions();
    $code = function (string $lang, string $label, string $text) use ($e, $base, $sdk): string {
        $text = str_replace(['{BASE}', '{JSV}', '{PYV}'], [$base, $sdk['js'], $sdk['py']], $text);
        return '<figure class="cvd-code"><figcaption><span>' . $e($label) . '</span><button type="button" class="cvd-copy" data-copy>Copiar</button></figcaption>'
            . '<pre data-lang="' . $e($lang) . '"><code>' . $e($text) . '</code></pre></figure>';
    };

    $batch = <<<'TXT'
curl -s {BASE}/api/constancia/public/verify-batch \
  -H 'Content-Type: application/json' \
  -d '{"items":["HC-2026-000001",{"number":"HC-2026-000002","sha512":"<sha512 del archivo>"}]}'
TXT;
    $batchKey = <<<'TXT'
# Con clave de integrador (cuota propia; pídela al administrador). Nunca la pongas en código del navegador.
curl -s {BASE}/api/constancia/public/verify-batch \
  -H "Authorization: Bearer $HASHCOD_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"items":["HC-2026-000001"]}'
# Cabecera X-RateLimit-Limit = tu cuota por minuto; 401 si la clave no es válida o está revocada; 429 si la superas.
TXT;
    $batchAnswer = <<<'TXT'
{
  "ok": true, "count": 2,
  "results": [
    { "number": "HC-2026-000001", "found": true, "status": "vigente", "valid": true,
      "checks": [{ "id": "signature", "ok": true }, { "id": "jcs_hash", "ok": true }, "…"],
      "ledgerIntact": true, "genTimeUtc": "2026-11-05T02:00:00Z", "fingerprint": "…",
      "verifyUrl": "{BASE}/verify/HC-2026-000001" },
    { "number": "HC-2026-000002", "found": true, "valid": true, "fileMatch": true, "aiProvenance": { "generator": "…" } }
  ]
}
TXT;
    $jsonld = <<<'TXT'
N=HC-2026-000001
curl -s -o $N.jsonld {BASE}/api/constancia/public/$N.jsonld
# La huella de la constancia es el SHA-512 de esos bytes exactos:
sha512sum $N.jsonld
curl -s {BASE}/api/constancia/public/$N | grep -o '"fingerprint":"[a-f0-9]*"'
# Clave pública del emisor (guárdala junto a la credencial):
curl -s {BASE}/.well-known/did.json
TXT;
    $payload = <<<'TXT'
POST /tu/webhook
Content-Type: application/json
X-Hashcod-Event: constancia.issued          (o constancia.revoked, ping)
X-Hashcod-Delivery: 6f1c…                   (id único: úsalo para ignorar duplicados)
X-Hashcod-Timestamp: 1762320000             (segundos Unix)
X-Hashcod-Signature: sha256=<hex>           (HMAC-SHA256 del secreto sobre "timestamp.cuerpo")

{ "id": "6f1c…", "event": "constancia.issued", "createdAt": "2026-11-05T02:00:00Z",
  "data": { "number": "HC-2026-000001", "status": "vigente", "fingerprint": "…", "genTimeUtc": "…",
            "visibility": "public", "revokedAt": null, "verifyUrl": "{BASE}/verify/HC-2026-000001" } }
TXT;
    $node = <<<'TXT'
// Node.js + Express. Usa el cuerpo CRUDO: re-serializar el JSON cambia los bytes y la firma no coincide.
const crypto = require('node:crypto');
const express = require('express');
const app = express();

app.post('/hashcod/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const ts = req.get('X-Hashcod-Timestamp') || '';
  const sig = req.get('X-Hashcod-Signature') || '';
  const expected = 'sha256=' + crypto.createHmac('sha256', process.env.HASHCOD_WEBHOOK_SECRET)
    .update(ts + '.').update(req.body).digest('hex');
  const valid = sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!valid || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return res.sendStatus(401);
  const event = JSON.parse(req.body);   // event.event, event.data.number…
  res.sendStatus(204);                  // responde 2xx rápido; procesa en segundo plano
});
app.listen(3000);
TXT;
    $python = <<<'TXT'
# Python + Flask
import hashlib, hmac, os, time
from flask import Flask, abort, request

app = Flask(__name__)

@app.post('/hashcod/webhook')
def hashcod_webhook():
    ts = request.headers.get('X-Hashcod-Timestamp', '')
    body = request.get_data()  # bytes crudos
    expected = 'sha256=' + hmac.new(os.environ['HASHCOD_WEBHOOK_SECRET'].encode(),
                                    ts.encode() + b'.' + body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get('X-Hashcod-Signature', '')):
        abort(401)
    if not ts.isdigit() or abs(time.time() - int(ts)) > 300:
        abort(401)
    event = request.get_json()  # event['event'], event['data']['number']…
    return '', 204
TXT;
    $php = <<<'TXT'
<?php
// PHP puro
$body = file_get_contents('php://input');
$ts = $_SERVER['HTTP_X_HASHCOD_TIMESTAMP'] ?? '';
$expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $body, getenv('HASHCOD_WEBHOOK_SECRET'));
if (!hash_equals($expected, $_SERVER['HTTP_X_HASHCOD_SIGNATURE'] ?? '') || abs(time() - (int)$ts) > 300) {
    http_response_code(401);
    exit;
}
$event = json_decode($body, true);  // $event['event'], $event['data']['number']…
http_response_code(204);
TXT;
    $hcod = <<<'TXT'
# Todas las comprobaciones (firma, huella, compromiso, sello de tiempo, roles y ancla externa):
php bin/hcod verify HC-2026-000001 --base {BASE}
# Sin depender de la red para el paquete, con el archivo y el prompt:
php bin/hcod verify HC-2026-000001 --cod HC-2026-000001.cod --asset contrato.pdf --prompt prompt.txt
# Código de salida 0 solo si todo pasa: úsalo en scripts y pipelines de CI.
TXT;

    $sdkNode = <<<'TXT'
npm install {BASE}/sdk/hashcod-constancia-{JSV}.tgz

// Node.js ≥ 18, sin dependencias (dentro de una función async)
const { verifyConstancia, verifyWebhook } = require('hashcod-constancia');

const r = await verifyConstancia('HC-2026-000001', { base: '{BASE}' });
console.log(r.ok, r.fingerprint);          // firma eddsa-jcs-2022 + bytes canónicos

// En tu receptor de webhooks (cuerpo crudo):
verifyWebhook({ secret: process.env.HASHCOD_WEBHOOK_SECRET, body: req.body,
  timestamp: req.get('X-Hashcod-Timestamp'), signature: req.get('X-Hashcod-Signature') });
TXT;
    $sdkPython = <<<'TXT'
pip install {BASE}/sdk/hashcod_constancia-{PYV}-py3-none-any.whl

# Python ≥ 3.8, solo biblioteca estándar (Ed25519 incluido)
import os
from hashcod_constancia import verify_constancia, verify_webhook

r = verify_constancia('HC-2026-000001', base='{BASE}')
print(r['ok'], r['fingerprint'])

ok = verify_webhook(os.environ['HASHCOD_WEBHOOK_SECRET'], request.get_data(),
                    request.headers.get('X-Hashcod-Timestamp'), request.headers.get('X-Hashcod-Signature'))

# Terminal: hashcod-constancia HC-2026-000001   (código de salida 0 si es válida)
TXT;

    $nav = '<nav class="cvd-nav" aria-label="Contenido"><a href="#lote">API por lotes</a><a href="#jsonld">JSON-LD firmado</a><a href="#webhooks">Webhooks</a><a href="#sdk">SDK</a><a href="#cli">hcod verify</a></nav>';
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<title>Integraciones · Constancias Hashcod</title><link rel="stylesheet" href="/components/constancia-verify.css?v=15"></head><body><main class="cv cvd">'
        . '<p class="cv-domain">Dominio verificado: <strong>' . $e($domain) . '</strong> <small>(las URL de esta guía usan este dominio)</small></p>'
        . '<h1>Integra las constancias en tus sistemas</h1>'
        . '<p class="cv-lead">Verifica obras y archivos tokenizados —también los creados con IA— desde tu código: consulta por lotes, guarda la prueba firmada y recibe avisos firmados cuando una constancia se emite o se revoca. Sin claves de API para leer: todo lo público es verificable por cualquiera.</p>'
        . $nav
        . '<section id="lote"><h2>1 · API de verificación por lotes</h2><p><code>POST /api/constancia/public/verify-batch</code> · hasta <b>50</b> elementos · 10 consultas por minuto e IP (o la cuota de tu clave de API) · CORS abierto, sin cookies. Cada elemento es un número o <code>{number, sha512}</code> con el SHA-512 del archivo (calcúlalo tú: el archivo nunca se envía).</p>'
        . $code('bash', 'Petición', $batch) . $code('bash', 'Con clave de API (integradores)', $batchKey) . $code('json', 'Respuesta (resumida)', $batchAnswer)
        . '<ul class="cvd-list"><li><b>valid</b>: firma, huella, compromiso, sello de tiempo y roles correctos, libro intacto y estado vigente.</li><li><b>fileMatch</b>: el archivo es el registrado o una hoja de su manifiesto Merkle. En constancias <b>privadas</b> siempre es <code>null</code>: la API nunca revela si un archivo coincide.</li><li>Errores por elemento (<code>invalid_number</code>, <code>invalid_sha512</code>, <code>found: false</code>) no tumban el lote.</li></ul>'
        . '<p>Sin programar: <a href="/verificar-lote">Verificar lote</a> en el navegador, con exportación a CSV.</p></section>'
        . '<section id="jsonld"><h2>2 · Prueba portable (JSON-LD firmado)</h2><p><code>GET /api/constancia/public/{N}.jsonld</code> entrega la credencial W3C <b>tal como se firmó</b> (<code>eddsa-jcs-2022</code>, Ed25519) con la procedencia de IA. Guárdala: se verifica sin esta plataforma con la clave de <code>/.well-known/did.json</code>.</p>'
        . $code('bash', 'Descargar y comprobar la huella', $jsonld) . '</section>'
        . '<section id="webhooks"><h2>3 · Webhooks firmados</h2><p>El administrador registra tu URL (<b>https</b> pública, puerto 443) y te entrega un secreto <code>whsec_…</code> una sola vez. Reintentos a 1 min, 5 min, 30 min, 2 h y 6 h si no respondes 2xx. Los avisos no contienen datos del titular.</p>'
        . $code('http', 'Formato del aviso', $payload)
        . '<p>Verifica <b>siempre</b> la firma con el cuerpo crudo, compara en tiempo constante, rechaza marcas de tiempo de más de 5 minutos y descarta <code>X-Hashcod-Delivery</code> repetidos.</p>'
        . $code('javascript', 'Node.js', $node) . $code('python', 'Python', $python) . $code('php', 'PHP', $php) . '</section>'
        . '<section id="sdk"><h2>4 · SDK para Node.js y Python</h2><p>Dos paquetes mínimos <b>sin dependencias</b>, servidos desde este dominio: verifican la firma de la credencial con la clave de <code>did.json</code>, que los bytes descargados sean exactamente los firmados, y la firma de los webhooks. No envían nada a la plataforma salvo las dos descargas públicas.</p>'
        . $code('javascript', 'SDK · Node.js', $sdkNode) . $code('python', 'SDK · Python', $sdkPython)
        . '<p>Descarga directa: <a href="/sdk/hashcod-constancia-' . $e($sdk['js']) . '.tgz">npm (.tgz)</a> · <a href="/sdk/hashcod_constancia-' . $e($sdk['py']) . '-py3-none-any.whl">Python (.whl)</a> · <a href="/sdk/hashcod-constancia.js">módulo de un archivo (.js)</a>.</p></section>'
        . '<section id="cli"><h2>5 · hcod verify</h2>' . $code('bash', 'Terminal', $hcod) . '</section>'
        . '<p class="cv-cli"><a href="/verificar-lote">Verificar lote</a> · <a href="/.well-known/did.json">did.json del emisor</a></p>'
        . '</main><script src="/components/constancia-docs.js?v=1"></script></body></html>';
}
