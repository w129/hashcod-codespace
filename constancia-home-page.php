<?php
declare(strict_types=1);
/**
 * Public landing page of the constancias (https://<platform domain>/constancias): what tokenizing AI creations means
 * on Hashcod, for creators and companies, and a map of every public tool. Live counts only (no holder, asset or account
 * data). Served by constanciaServePublic() under the same strict CSP as the verification pages; no script.
 */
function constanciaHomeCounts(PDO $pdo): array {
    $n = fn(string $sql) => (int)$pdo->query($sql)->fetchColumn();
    $out = ['total' => $n('SELECT COUNT(*) FROM constancias'), 'vigentes' => $n("SELECT COUNT(*) FROM constancias WHERE status = 'vigente'"),
        'ai' => $n("SELECT COUNT(*) FROM constancias WHERE ai_use IN ('assisted', 'generated')"), 'bitcoin' => 0];
    try { require_once __DIR__ . '/constancia-ots.php'; constanciaOtsSchema($pdo); $out['bitcoin'] = $n("SELECT COUNT(*) FROM ots_proofs WHERE status = 'complete'"); } catch (Throwable) { /* table not created yet */ }
    return $out;
}

function constanciaHomePage(string $domain, array $counts): string {
    $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $fmt = fn($v) => number_format((int)$v, 0, ',', '.');
    $step = fn(string $n, string $title, string $text) => '<li class="cvh-step"><span class="cvh-step-n" aria-hidden="true">' . $n . '</span><div><h3>' . $e($title) . '</h3><p>' . $text . '</p></div></li>';
    $card = fn(string $title, string $text, string $tag = '') => '<li class="cvh-card"><h3>' . $e($title) . ($tag !== '' ? ' <small>' . $e($tag) . '</small>' : '') . '</h3><p>' . $text . '</p></li>';
    $tool = fn(string $href, string $title, string $text) => '<li><a class="cvh-tool" href="' . $e($href) . '"><b>' . $e($title) . '</b><span>' . $text . '</span><i aria-hidden="true">→</i></a></li>';
    $tile = fn(string $label, $value, string $sub) => '<div class="cvt-tile"><span>' . $e($label) . '</span><b>' . $e($fmt($value)) . '</b><small>' . $e($sub) . '</small></div>';

    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<title>Constancias Hashcod · Tokeniza lo que creas con IA</title>'
        . '<meta name="description" content="Registra, prueba y verifica lo que creas con IA: constancia firmada con sello de tiempo, procedencia de IA, credencial de contenido y anclaje en Bitcoin. Verificable por cualquiera, sin subir tus archivos.">'
        . '<link rel="canonical" href="https://' . $e($domain) . '/constancias"><link rel="stylesheet" href="/components/constancia-verify.css?v=17"></head><body><main class="cv cvh">'
        . '<p class="cv-domain">Dominio verificado: <strong>' . $e($domain) . '</strong> <small>(comprueba que la barra de direcciones muestre este dominio)</small></p>'

        . '<header class="cvh-hero"><p class="cvh-eyebrow">Constancias Hashcod</p><h1>Tokeniza lo que creas con IA</h1>'
        . '<p class="cv-lead">Una constancia de Hashcod deja prueba de <b>qué</b> creaste, <b>cuándo</b> y <b>cómo</b> —por ti, asistido o generado por IA—, firmada por el emisor y verificable por cualquiera, hoy y dentro de años, sin depender de esta plataforma. Tu archivo <b>nunca se sube</b>: solo su huella.</p>'
        . '<p class="cvh-cta"><a class="cv-download" href="/#constancias">Solicitar una constancia</a><a class="cv-download cv-download--ghost" href="/verificar-manifiesto">Comprobar un archivo o PDF</a></p></header>'

        . '<section class="cvt-tiles" aria-label="En cifras">'
        . $tile('Constancias emitidas', $counts['total'], $fmt($counts['vigentes']) . ' vigentes')
        . $tile('Con procedencia de IA', $counts['ai'], 'asistidas o generadas')
        . $tile('Confirmadas en Bitcoin', $counts['bitcoin'], 'OpenTimestamps') . '</section>'

        . '<section aria-labelledby="cvh-how"><h2 id="cvh-how">Cómo funciona</h2><ol class="cvh-steps">'
        . $step('1', 'Huella en tu navegador', 'Eliges el archivo (o un lote) y tu navegador calcula su SHA-512. El archivo no sale de tu equipo; si lo creaste con IA, el prompt tampoco: solo su huella.')
        . $step('2', 'Constancia firmada y sellada', 'Hashcod emite una credencial W3C firmada (Ed25519, <code>eddsa-jcs-2022</code>) con un sello de tiempo RFC 3161 de una autoridad independiente.')
        . $step('3', 'Procedencia y credencial de contenido', 'Modelo o herramienta, aporte humano y tipo de origen digital quedan firmados dentro, y un manifiesto inspirado en C2PA viaja con el archivo y dentro del PDF.')
        . $step('4', 'Bitcoin y registro público', 'La credencial se ancla en Bitcoin con OpenTimestamps y cada emisión queda en un libro público de solo-anexión que nadie puede reescribir sin que se note.')
        . '</ol></section>'

        . '<section aria-labelledby="cvh-get"><h2 id="cvh-get">Qué recibes</h2><ul class="cvh-cards">'
        . $card('Constancia en PDF/A', 'Con QR de verificación, el paquete <code>.cod</code> y la credencial de contenido incrustados: quien solo reciba el PDF conserva toda la prueba.')
        . $card('Credencial W3C firmada', 'JSON-LD verificable sin la plataforma con la clave pública de <code>did.json</code>.', 'JSON-LD')
        . $card('Credencial de contenido', 'Dice cómo se hizo (persona, asistido o generado por IA) y lo une a tu constancia.', 'C2PA')
        . $card('Prueba en Bitcoin', 'Archivo <code>.ots</code> que demuestra que la credencial existía antes de un bloque.', 'OpenTimestamps')
        . $card('Insignia para tu web', '«Constancia Hashcod · vigente» con enlace a la verificación, sin datos del titular.')
        . '</ul></section>'

        . '<section aria-labelledby="cvh-who"><h2 id="cvh-who">Para quién</h2><div class="cvh-two">'
        . '<div class="cvh-panel"><h3>Creadores</h3><ul class="cvd-list"><li>Demuestra que tu obra existía en una fecha, aunque otro la publique después.</li><li>Declara con honestidad el uso de IA y tu aporte humano, sin revelar el prompt.</li><li>Muestra la insignia en tu portafolio y comparte el enlace de verificación.</li></ul></div>'
        . '<div class="cvh-panel"><h3>Empresas y equipos</h3><ul class="cvd-list"><li>Verifica entregables y lotes de archivos generados con IA antes de usarlos.</li><li>Integra la verificación en tus sistemas: API por lotes, webhooks firmados y SDK.</li><li>Conserva pruebas portables que tu auditoría puede comprobar sin depender de nadie.</li></ul></div>'
        . '</div></section>'

        . '<section aria-labelledby="cvh-tools"><h2 id="cvh-tools">Herramientas públicas</h2><ul class="cvh-tools">'
        . $tool('/verificar-manifiesto', 'Comprobar una credencial de contenido', 'Arrastra el PDF o el manifiesto: firma, origen digital y si tu archivo coincide.')
        . $tool('/verificar-lote', 'Verificar un lote', 'Varias constancias a la vez, con sus archivos, y exportación a CSV.')
        . $tool('/transparencia', 'Registro de transparencia', 'La cabeza firmada del libro público, su historial y la cadena comprobada en vivo.')
        . $tool('/integraciones', 'Integraciones', 'API por lotes, JSON-LD, webhooks firmados y ejemplos en Node, Python y PHP.')
        . $tool('/integraciones#sdk', 'SDK para Node.js y Python', 'Verifica constancias y webhooks desde tu código, sin dependencias.')
        . $tool('/.well-known/did.json', 'Clave pública del emisor', 'El documento DID con el que cualquiera comprueba las firmas.')
        . '</ul><p class="cv-cli">Cada constancia tiene además su página <code>https://' . $e($domain) . '/verify/HC-AAAA-NNNNNN</code> (la abre el QR del PDF).</p></section>'

        . '<section aria-labelledby="cvh-limits"><h2 id="cvh-limits">Lo que conviene saber</h2><ul class="cvd-list">'
        . '<li>La constancia prueba existencia, integridad y autoría <b>declarada</b> en una fecha; no sustituye los registros ante ONAPI u ONDA.</li>'
        . '<li>Una constancia puede revocarse: comprueba siempre su estado en línea, no solo el PDF impreso.</li>'
        . '<li>La procedencia de IA la declara el titular; Hashcod la firma tal cual para que no pueda cambiarse después.</li></ul></section>'
        . '<p class="cv-cli"><a href="/#constancias">Mis constancias</a> · <a href="/transparencia">Transparencia</a> · <a href="/integraciones">Integraciones</a></p>'
        . '</main></body></html>';
}
