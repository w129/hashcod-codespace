<?php
declare(strict_types=1);
/**
 * Public transparency register (https://<platform domain>/transparencia and /api/constancia/public/transparency):
 * the signed, time-stamped head of the append-only ledger, its anchor history, the live chain check and counts
 * (constancias, revoked, anchored / confirmed in Bitcoin). No holder, asset or account data.
 */
require_once __DIR__ . '/constancia-ledger-anchor.php';
require_once __DIR__ . '/constancia-ots.php';

function constanciaTransparencyData(PDO $pdo): array {
    constanciaAnchorSchema($pdo);
    constanciaOtsSchema($pdo);
    $total = (int)$pdo->query('SELECT COUNT(*) FROM constancias')->fetchColumn();
    $revoked = (int)$pdo->query("SELECT COUNT(*) FROM constancias WHERE status = 'revocada'")->fetchColumn();
    $entries = (int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn();
    $anchored = (int)$pdo->query('SELECT COUNT(*) FROM ots_proofs')->fetchColumn();
    $confirmed = (int)$pdo->query("SELECT COUNT(*) FROM ots_proofs WHERE status = 'complete'")->fetchColumn();
    $break = constanciaLedgerCheck($pdo);
    $history = [];
    foreach ($pdo->query('SELECT id, ledger_seq, head_hash, fingerprint, anchors_json, created_at FROM ledger_anchors ORDER BY id DESC LIMIT 60')->fetchAll(PDO::FETCH_ASSOC) as $a) {
        $anchors = json_decode((string)$a['anchors_json'], true) ?: [];
        $history[] = ['seq' => (int)$a['ledger_seq'], 'headHash' => $a['head_hash'], 'fingerprint' => $a['fingerprint'], 'anchoredAt' => gmdate('Y-m-d\TH:i:s\Z', (int)$a['created_at']),
            'tsa' => array_values(array_map(fn($x) => ['role' => $x['role'] ?? '', 'status' => $x['status'] ?? '', 'genTime' => $x['genTime'] ?? null], array_filter($anchors, 'is_array')))];
    }
    $head = constanciaLedgerAnchorPublic($pdo);
    $verify = $head ? constanciaLedgerAnchorVerify($head, constanciaDidDocument(), constanciaCaFile()) : null;
    // the published head must describe the live ledger (same length and last hash) unless new entries are waiting for their anchor
    $last = $pdo->query('SELECT seq, entry_hash FROM ledger ORDER BY seq DESC LIMIT 1')->fetch(PDO::FETCH_ASSOC) ?: null;
    return ['ok' => true, 'domain' => constanciaDomain(), 'issuer' => constanciaIssuerDid(), 'generatedAt' => gmdate('Y-m-d\TH:i:s\Z'),
        'ledger' => ['entries' => $entries, 'intact' => $break === null, 'breakAt' => $break, 'lastSeq' => $last ? (int)$last['seq'] : 0, 'lastHash' => $last['entry_hash'] ?? null],
        'constancias' => ['total' => $total, 'vigentes' => $total - $revoked, 'revoked' => $revoked, 'anchoredInBitcoin' => $anchored, 'confirmedInBitcoin' => $confirmed],
        'head' => $head, 'headChecks' => $verify ? $verify['checks'] : null, 'headValid' => $verify ? (bool)$verify['ok'] : null,
        'history' => $history];
}

function constanciaTransparencyPage(array $d): string {
    $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $fmt = fn($n) => number_format((int)$n, 0, ',', '.');
    $base = 'https://' . $d['domain'];
    $c = $d['constancias']; $l = $d['ledger'];
    $headSeq = $d['head']['head']['ledger']['seq'] ?? null;
    $headHash = $d['head']['head']['ledger']['headHash'] ?? null;
    $current = $headSeq !== null && (int)$headSeq === (int)$l['lastSeq'] && hash_equals((string)$headHash, (string)$l['lastHash']);
    $tile = fn($label, $value, $sub = '') => '<div class="cvt-tile"><span>' . $e($label) . '</span><b>' . $e($value) . '</b>' . ($sub !== '' ? '<small>' . $e($sub) . '</small>' : '') . '</div>';
    $out = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Transparencia · Constancias Hashcod</title>'
        . '<link rel="stylesheet" href="/components/constancia-verify.css?v=15"></head><body><main class="cv cvd cvt">'
        . '<p class="cv-domain">Dominio verificado: <strong>' . $e($d['domain']) . '</strong> <small>(emisor ' . $e($d['issuer']) . ')</small></p>'
        . '<h1>Registro público de transparencia</h1>'
        . '<p class="cv-lead">Cada constancia emitida o revocada se apunta en un <b>libro de solo-anexión</b> encadenado por hashes. Su cabeza se firma y se sella en el tiempo por autoridades externas, así que cualquiera puede comprobar que el historial no se reescribió. Aquí no hay datos de titulares ni de archivos.</p>'
        . '<p class="cv-state ' . ($l['intact'] ? 'ok' : 'bad') . '" role="status">' . ($l['intact'] ? 'Cadena del libro íntegra: ' . $fmt($l['entries']) . ' asientos verificados ahora mismo.' : 'ATENCIÓN: la cadena del libro se rompe en el asiento ' . $e($l['breakAt']) . '.') . '</p>'
        . '<section class="cvt-tiles">' . $tile('Constancias emitidas', $fmt($c['total']), $fmt($c['vigentes']) . ' vigentes')
        . $tile('Revocadas', $fmt($c['revoked'])) . $tile('Ancladas en Bitcoin', $fmt($c['anchoredInBitcoin']), 'OpenTimestamps')
        . $tile('Confirmadas en Bitcoin', $fmt($c['confirmedInBitcoin']), 'en un bloque') . '</section>';
    $out .= '<section><h2>Cabeza firmada del libro</h2>';
    if ($d['head']) {
        $checks = $d['headChecks'] ?? [];
        $labels = ['signature' => 'Firma Ed25519 del emisor', 'type' => 'Tipo HashcodLedgerHead', 'fingerprint' => 'Huella SHA-512 de la cabeza', 'tsa_primary' => 'Sello de tiempo principal (RFC 3161, cadena verificada)', 'tsa_external' => 'Sello de tiempo externo (RFC 3161, cadena verificada)', 'timestamped' => 'Sellada en el tiempo por al menos una autoridad'];
        $out .= '<dl class="cvt-dl"><dt>Asientos</dt><dd>' . $fmt($headSeq) . ($current ? ' <small>(al día)</small>' : ' <small>(el libro tiene ' . $fmt($l['lastSeq']) . '; la siguiente ancla lo cubrirá)</small>') . '</dd>'
            . '<dt>Hash de la cabeza</dt><dd class="mono">' . $e($headHash) . '</dd><dt>Huella firmada</dt><dd class="mono">' . $e($d['head']['fingerprint']) . '</dd>'
            . '<dt>Anclada</dt><dd>' . $e($d['head']['anchoredAt']) . '</dd></dl><ul class="cv-checks">';
        foreach ($checks as $k => $v) if (is_bool($v)) $out .= '<li class="' . ($v ? 'ok' : 'bad') . '"><b>' . ($v ? '✓' : '✗') . '</b> ' . $e($labels[$k] ?? $k) . '</li>';
        $out .= '</ul><p class="cv-downloads"><a class="cv-download" href="/api/constancia/ledger-head">Cabeza firmada (JSON)</a><a class="cv-download cv-download--ghost" href="/api/constancia/public/transparency">Este registro (JSON)</a><a class="cv-download cv-download--ghost" href="/.well-known/did.json">Clave del emisor</a></p>';
    } else {
        $out .= '<p class="cv-private">Aún no hay una cabeza firmada (se crea con la primera constancia).</p>';
    }
    $out .= '</section><section><h2>Historial de anclas</h2>';
    if ($d['history']) {
        $out .= '<div class="cvb-scroll"><table class="cvb-table"><thead><tr><th scope="col">Asientos</th><th scope="col">Hash de la cabeza</th><th scope="col">Anclada</th><th scope="col">Sellos de tiempo</th></tr></thead><tbody>';
        foreach ($d['history'] as $h) {
            $tsa = implode(' · ', array_map(fn($t) => ($t['status'] === 'ok' ? '✓ ' : '✗ ') . ($t['role'] === 'external' ? 'externo' : 'principal'), $h['tsa']));
            $out .= '<tr class="ok"><td data-label="Asientos">' . $fmt($h['seq']) . '</td><td data-label="Hash" class="mono">' . $e(substr($h['headHash'], 0, 24)) . '…</td><td data-label="Anclada">' . $e($h['anchoredAt']) . '</td><td data-label="Sellos">' . $e($tsa) . '</td></tr>';
        }
        $out .= '</tbody></table></div>';
    } else $out .= '<p class="cv-private">Sin anclas todavía.</p>';
    $out .= '</section><details class="cv-offline" open><summary>Cómo comprobar que el libro no se reescribió</summary><ol>'
        . '<li><b>Guarda la cabeza de hoy:</b> <code>curl -s ' . $e($base) . '/api/constancia/ledger-head &gt; cabeza-' . gmdate('Y-m-d') . '.json</code>. Es pública y está firmada.</li>'
        . '<li><b>Firma:</b> la cabeza es una credencial <code>eddsa-jcs-2022</code>; verifícala con la clave de <code>' . $e($base) . '/.well-known/did.json</code>, como una constancia.</li>'
        . '<li><b>Fecha:</b> su huella SHA-512 está sellada por dos autoridades de sellado de tiempo (RFC 3161) independientes de esta plataforma (<code>openssl ts -verify</code>).</li>'
        . '<li><b>Solo crece:</b> mañana, el número de asientos debe ser igual o mayor y cada ancla del historial debe seguir existiendo con el mismo hash. Si un hash anterior cambia o desaparece, el libro se reescribió.</li>'
        . '<li><b>Constancias concretas:</b> cada una lleva además su propia prueba OpenTimestamps anclada en Bitcoin (<code>ots verify</code>) y su verificación en <code>' . $e($base) . '/verify/HC-…</code>.</li>'
        . '</ol></details><p class="cv-cli"><a href="/integraciones">Integrar en tus sistemas</a> · <a href="/verificar-lote">Verificar lote</a></p></main></body></html>';
    return $out;
}
