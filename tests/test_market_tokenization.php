<?php
declare(strict_types=1);
// Índices automáticos de tokenización (hashcod-market-tokenization.php). La fórmula se prueba sin base de datos; la creación,
// la sincronización, la visibilidad y la edición necesitan PostgreSQL (HASHCOD_STATE_DATABASE_URL).
// Uso: php tests/test_market_tokenization.php
$_SERVER['HTTP_HOST'] = $_SERVER['HTTP_HOST'] ?? '127.0.0.1';
require __DIR__ . '/../shared-kv.php';
require __DIR__ . '/../platform-auth-lib.php';
require __DIR__ . '/../desktop-runtime.php';
require __DIR__ . '/../hashcod-market-lib.php';

$fail = 0;
$check = function (bool $ok, string $label) use (&$fail): void { echo ($ok ? 'PASS ' : 'FAIL ') . $label . "\n"; if (!$ok) $fail++; };
$near = fn(float $a, float $b) => abs($a - $b) < 0.01;

$t0 = 1_800_000_000; $day = 86400;
$ev = [['kind' => 'status', 'status' => 'pending', 't' => $t0]];
$check($near(tokIndexLevel($ev, $t0), 100), 'enviada: 100');
$ev[] = ['kind' => 'status', 'status' => 'in_progress', 't' => $t0 + $day];
$check($near(tokIndexLevel($ev, $t0 + $day), 130) && $near(tokIndexLevel($ev, $t0 + 3 * $day), 133), 'en proceso: 130 y +1,5 por día');
$check($near(tokIndexLevel($ev, $t0 + 40 * $day), 155), 'en proceso: techo 155');
$delayed = array_merge($ev, [['kind' => 'status', 'status' => 'delayed', 't' => $t0 + 3 * $day]]);
$check($near(tokIndexLevel($delayed, $t0 + 3 * $day), 118) && $near(tokIndexLevel($delayed, $t0 + 5 * $day), 116), 'retrasada: −15 desde 133 y −1 por día');
$check($near(tokIndexLevel($delayed, $t0 + 400 * $day), 85), 'retrasada: suelo 85');
$full = array_merge($ev, [['kind' => 'status', 'status' => 'awaiting_payment', 't' => $t0 + 3 * $day],
    ['kind' => 'status', 'status' => 'completed', 't' => $t0 + 5 * $day], ['kind' => 'constancia', 'number' => 'HC-2026-000001', 't' => $t0 + 6 * $day]]);
$check($near(tokIndexLevel($full, $t0 + 4 * $day), 166) && $near(tokIndexLevel($full, $t0 + 5 * $day), 200) && $near(tokIndexLevel($full, $t0 + 7 * $day), 210),
    'esperando pago 165 (+1/día), completada 200, constancia +10');
$prev = 0; $monotonic = true;
for ($t = $t0; $t <= $t0 + 7 * $day; $t += 3600) { $l = tokIndexLevel($full, $t); if ($l + 1e-9 < $prev) $monotonic = false; $prev = $l; }
$check($monotonic, 'sin retrasos, el índice solo sube');

if (!sharedKvEnabled()) { echo "SKIP creación y visibilidad (HASHCOD_STATE_DATABASE_URL no está definido)\n"; }
else {
    $req = sprintf('%08x-1111-4222-8333-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));
    $sym = tokIndexSymbol($req);
    $created = gmdate('c', time() - 3 * $day);
    tokIndexRecord($req, ['status' => 'pending', 'at' => $created, 'uid' => 'owner-uid-1']);
    $cat = hashcodMarketCatalog(true);
    $check(isset($cat[$sym]) && $cat[$sym]['recipeMode'] === 'tokenization' && $cat[$sym]['active'] === false && $cat[$sym]['owner'] === 'owner-uid-1', "al enviar la solicitud se crea $sym, privado y con su titular");
    tokIndexRecord($req, ['status' => 'in_progress', 'at' => gmdate('c', time() - 2 * $day)]);
    tokIndexSync([['id' => $req, 'name' => 'contrato.pdf', 'status' => 'awaiting_payment', 'createdAt' => $created]]);
    $h = hashcodMarketHistory(hashcodMarketCatalog(true)[$sym], '1h');
    $last = end($h['candles']);
    $check(count($h['candles']) >= 70 && $near($h['candles'][0]['open'], 100) && $last['close'] >= 165, 'velas de 1 h desde 100 hasta esperando pago (' . count($h['candles']) . ' velas, cierre ' . $last['close'] . ')');
    $check(hashcodMarketCatalog(true)[$sym]['name'] === 'Tokenización · contrato.pdf' && $h['instrument']['tokenization']['label'] === 'Esperando pago', 'la lista del administrador pone nombre y estado');
    $check(!array_key_exists('owner', $h['instrument']), 'el titular no se publica en la vista');
    $volume = array_sum(array_column($h['candles'], 'volume'));
    $check($volume === 3, "el volumen cuenta los eventos de la tokenización ($volume)");

    // Visibilidad: el titular lo ve sin publicar; otra cuenta, no.
    $GLOBALS['__tokTestUid'] = 'owner-uid-1';
    $visibleFor = static function (string $uid) use ($sym): bool {
        $catalog = hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_CATALOG_NS, 'instruments'));
        return (bool)array_filter($catalog, static fn(array $i): bool => $i['symbol'] === $sym && ($i['active'] === true
            || (($i['recipeMode'] ?? '') === 'tokenization' && hash_equals((string)($i['owner'] ?? ''), $uid))));
    };
    $check($visibleFor('owner-uid-1') && !$visibleFor('otra-cuenta'), 'privado: lo ve su titular y no otra cuenta');

    $edited = tokIndexAdminEdit($sym, ['name' => 'Contrato Hashcod', 'active' => true]);
    tokIndexRecord($req, ['status' => 'completed', 'name' => 'contrato.pdf']);
    $after = hashcodMarketCatalog(true)[$sym];
    $check($edited['active'] === true && $after['active'] === true && $after['name'] === 'Contrato Hashcod', 'el administrador lo publica y renombra; la tokenización no deshace su nombre');
    $check($after['tokenization']['status'] === 'completed' && $after['tokenization']['level'] >= 200, 'completada: nivel 200');

    // Limpieza
    sharedKvDelete(TOK_INDEX_NS, $req);
    sharedKvUpdate(HASHCOD_MARKET_CATALOG_NS, 'instruments', static function (?string $c) use ($sym) { $cat = hashcodMarketDecode($c); unset($cat[$sym]); return ['write', json_encode($cat ?: new stdClass())]; });
}
if ($fail) { fwrite(STDERR, "$fail comprobaciones fallaron\n"); exit(1); }
echo "Índices de tokenización correctos.\n";
