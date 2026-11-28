<?php
declare(strict_types=1);
/**
 * /api/shogi — la partida de Shogi de cada persona (shogi-lib.php, docs/SHOGI.md).
 *   GET                       la partida actual (si no hay, empieza una contra la IA); ?ply=N, la posición tras N jugadas.
 *   POST {action:"move", usi, n}        una jugada de la persona (n = jugadas que ve la página, para no pisar otra pestaña).
 *   POST {action:"ai", n}               la IA responde (solo cuando le toca).
 *   POST {action:"new", mode, level, side, handicap}   partida nueva.
 *   POST {action:"undo"} · {action:"hint"} · {action:"resign"} · {action:"declare"} · {action:"import", sfen} · {action:"kif"}
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/shogi-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$rate = securityRateAllowSliding('shogi', 120, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiadas jugadas seguidas. Espera un momento.'], 429);

function shogiFail(string $error, int $status = 422): never { hcsJson(['ok' => false, 'error' => $error], $status); }

/** Pide al motor; si no está o no responde, 503. Un error de reglas vuelve como 422 con su mensaje. */
function shogiCall(array $req): array {
    $res = shogiEngine($req);
    if ($res === null) shogiFail('El motor de Shogi no está disponible ahora. Intenta de nuevo.', 503);
    if (empty($res['ok'])) shogiFail(ucfirst(rtrim((string)($res['error'] ?? 'Jugada no válida'), '.')) . '.');
    return $res;
}

/** Guarda y responde; si otra pestaña cambió la partida mientras tanto, 409 con la partida buena. */
function shogiCommit(string $owner, array $doc, ?array $expected, array $state, array $extra = []): never {
    shogiCount($doc, $state);
    if (!shogiSave($owner, $doc, $expected)) {
        $fresh = shogiLoad($owner);
        $st = $fresh ? shogiCall(['op' => 'state', 'record' => $fresh['game']])['state'] : null;
        hcsJson(['ok' => false, 'conflict' => true, 'error' => 'La partida cambió en otra pestaña: se cargó la última jugada.'] + ($fresh && $st ? ['game' => shogiView($fresh, $st)] : []), 409);
    }
    hcsJson(shogiView($doc, $state, $extra));
}

try {
    $owner = pjOwner();
    $doc = shogiLoad($owner);
    if ($method === 'GET') {
        if ($doc === null) {
            $doc = shogiNewDoc(shogiSettings([]));
            $st = shogiCall(['op' => 'state', 'record' => $doc['game']]);
            shogiCommit($owner, $doc, null, $st['state']);
        }
        // ?ply=N: la posición después de N jugadas, para revisar la partida (solo lectura, sin legales).
        if (isset($_GET['ply']) && preg_match('/^\d{1,3}$/D', (string)$_GET['ply']) === 1) {
            $ply = min((int)$_GET['ply'], count($doc['game']['moves']));
            $st = shogiCall(['op' => 'state', 'record' => ['start' => $doc['game']['start'], 'moves' => array_slice($doc['game']['moves'], 0, $ply)]]);
            $st['state']['legal'] = [];
            hcsJson(['ok' => true, 'ply' => $ply, 'state' => $st['state']]);
        }
        $st = shogiCall(['op' => 'state', 'record' => $doc['game']]);
        hcsJson(shogiView($doc, $st['state']));
    }

    $in = json_decode((string)file_get_contents('php://input', false, null, 0, 64 * 1024), true);
    if (!is_array($in)) shogiFail('Petición no válida.', 400);
    $action = (string)($in['action'] ?? '');
    $expected = $doc;
    if ($doc === null && !in_array($action, ['new', 'import'], true)) shogiFail('No hay partida: empieza una nueva.', 404);
    // Las acciones sobre la partida llevan cuántas jugadas ve la página: si no coincide, otra pestaña jugó antes.
    if ($doc !== null && isset($in['n']) && (int)$in['n'] !== count($doc['game']['moves'])) {
        $st = shogiCall(['op' => 'state', 'record' => $doc['game']]);
        hcsJson(['ok' => false, 'conflict' => true, 'error' => 'La partida cambió en otra pestaña: se cargó la última jugada.', 'game' => shogiView($doc, $st['state'])], 409);
    }
    $now = (int)floor(microtime(true) * 1000);

    switch ($action) {
        case 'new':
            $new = shogiNewDoc(shogiSettings($in, $doc['settings'] ?? []), $doc);
            $st = shogiCall(['op' => 'state', 'record' => $new['game']]);
            shogiCommit($owner, $new, $doc, $st['state']);
        case 'import':
            $v = shogiCall(['op' => 'validate', 'sfen' => mb_substr((string)($in['sfen'] ?? ''), 0, 300)]);
            $settings = shogiSettings(['handicap' => 'even'] + $in, $doc['settings'] ?? []);
            $new = shogiNewDoc($settings, $doc, (string)$v['sfen']);
            $st = shogiCall(['op' => 'state', 'record' => $new['game']]);
            shogiCommit($owner, $new, $doc, $st['state']);
        case 'move':
            $usi = (string)($in['usi'] ?? '');
            if (preg_match('/^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/D', $usi) !== 1) shogiFail('Esa jugada no es válida.');
            $s = $doc['settings'];
            $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
            if ($s['mode'] === 'ai' && ($pre['side'] ?? '') !== $s['human']) shogiFail('Ahora le toca a la IA.', 409);
            $res = shogiCall(['op' => 'move', 'record' => $doc['game'], 'move' => $usi]);
            $doc['game'] = $res['record'];
            $doc['times'][] = $now;
            shogiCommit($owner, $doc, $expected, $res['state']);
        case 'ai':
            $s = $doc['settings'];
            $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
            if ($s['mode'] !== 'ai' || ($pre['status'] ?? '') !== 'playing' || ($pre['side'] ?? '') === $s['human']) shogiFail('Ahora no le toca a la IA.', 409);
            @set_time_limit(SHOGI_TIMEOUT + 10);
            $res = shogiCall(['op' => 'ai', 'record' => $doc['game'], 'level' => $s['level'], 'seed' => random_int(1, PHP_INT_MAX)]);
            $doc['game'] = $res['record'];
            $doc['times'][] = (int)floor(microtime(true) * 1000);
            shogiCommit($owner, $doc, $expected, $res['state'], ['ai' => $res['ai']]);
        case 'hint':
            $s = $doc['settings'];
            $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
            if ($s['mode'] === 'ai' && ($pre['side'] ?? '') !== $s['human']) shogiFail('Espera a que juegue la IA.', 409);
            @set_time_limit(SHOGI_TIMEOUT + 10);
            $res = shogiCall(['op' => 'hint', 'record' => $doc['game'], 'level' => 4, 'seed' => 1]);
            hcsJson(shogiView($doc, $res['state'], ['hint' => $res['hint']]));
        case 'undo':
            $s = $doc['settings'];
            $moves = count($doc['game']['moves']);
            if ($moves === 0) shogiFail('No hay jugadas que deshacer.');
            $n = 1;
            if ($s['mode'] === 'ai') {
                // Vuelve hasta que le toque otra vez a la persona: si ahora le toca a ella, la IA ya respondió y se quitan las dos.
                $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
                $n = min(($pre['side'] ?? '') === $s['human'] ? 2 : 1, $moves);
            }
            $res = shogiCall(['op' => 'undo', 'record' => $doc['game'], 'count' => $n]);
            $doc['game'] = $res['record'];
            $doc['times'] = array_slice($doc['times'], 0, count($doc['game']['moves']));
            $doc['counted'] = false;
            if ($s['mode'] === 'ai') {
                // Si se deshace una partida ya contada, se descuenta su resultado.
                $prev = shogiCall(['op' => 'state', 'record' => $expected['game']])['state'];
                if (!empty($expected['counted']) && ($prev['status'] ?? 'playing') !== 'playing') {
                    $w = (string)($prev['winner'] ?? '');
                    $key = $w === '' ? 'draws' : ($w === $s['human'] ? 'wins' : 'losses');
                    $doc['stats'][$key] = max(0, $doc['stats'][$key] - 1);
                }
            }
            shogiCommit($owner, $doc, $expected, $res['state']);
        case 'resign':
            $s = $doc['settings'];
            $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
            $by = $s['mode'] === 'ai' ? $s['human'] : (string)($pre['side'] ?? 'b');
            $res = shogiCall(['op' => 'resign', 'record' => $doc['game'], 'by' => $by]);
            $doc['game'] = $res['record'];
            shogiCommit($owner, $doc, $expected, $res['state']);
        case 'declare':
            $s = $doc['settings'];
            $pre = shogiCall(['op' => 'state', 'record' => $doc['game']])['state'];
            if ($s['mode'] === 'ai' && ($pre['side'] ?? '') !== $s['human']) shogiFail('Solo puedes declarar en tu turno.', 409);
            $res = shogiCall(['op' => 'declare', 'record' => $doc['game']]);
            $doc['game'] = $res['record'];
            shogiCommit($owner, $doc, $expected, $res['state']);
        case 'kif':
            $s = $doc['settings'];
            $ai = 'Hashcod IA (' . (SHOGI_LEVELS[$s['level']] ?? '') . ')';
            [$sente, $gote] = $s['mode'] === 'ai' ? ($s['human'] === 'b' ? ['Tú', $ai] : [$ai, 'Tú']) : ['Jugador 1', 'Jugador 2'];
            $res = shogiCall(['op' => 'kif', 'record' => $doc['game'], 'meta' => ['sente' => $sente, 'gote' => $gote, 'startedAt' => $doc['startedAt'], 'times' => $doc['times']]]);
            hcsJson(['ok' => true, 'kif' => $res['kif'], 'name' => 'shogi-' . gmdate('Ymd-His', intdiv((int)$doc['startedAt'], 1000)) . '.kif']);
        default:
            shogiFail('Acción desconocida.', 400);
    }
} catch (RuntimeException $e) {
    error_log('[shogi] ' . get_class($e) . ': ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'El Shogi no está disponible ahora. Intenta de nuevo.'], 503);
}
