<?php
declare(strict_types=1);
/**
 * Shogi (将棋) de la plataforma (docs/SHOGI.md): la partida de cada persona, guardada en el servidor, que es quien decide.
 *
 * - El motor es hashcod-shogi (opencriptg-web/cmd/shogi, Go): reglas completas, notación, IA y mates. Este archivo solo guarda
 *   la partida (posición inicial + jugadas USI) y lo llama; cada jugada se vuelve a comprobar desde el principio, así que una
 *   petición manipulada no puede colar una jugada ilegal.
 * - Dueño: la cuenta con sesión o, sin ella, el navegador (el mismo criterio que la bitácora: pjOwner).
 * - Almacén: PostgreSQL compartido (shared-kv.php); sin él, un archivo JSON por dueño con bloqueo.
 * - Escritura con comparación: si la partida cambió entre leerla y guardarla (otra pestaña), no se pisa.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/platform-journal-lib.php';

const SHOGI_NS = 'shogi';
const SHOGI_TIMEOUT = 15;
const SHOGI_LEVELS = [1 => 'Principiante', 2 => 'Fácil', 3 => 'Normal', 4 => 'Difícil', 5 => 'Maestro'];
const SHOGI_HANDICAPS = ['even', 'lance', 'bishop', 'rook', 'rook-lance', 'two', 'four', 'six'];

function shogiBin(): string { return (string)(getenv('HASHCOD_SHOGI_BIN') ?: '/usr/local/bin/hashcod-shogi'); }

/** Llama al motor con una petición; devuelve su respuesta (con ok/error) o null si no respondió. */
function shogiEngine(array $req): ?array {
    $bin = shogiBin();
    if (!is_file($bin) || !is_executable($bin)) return null;
    $input = (string)json_encode($req, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $proc = proc_open([$bin], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, sys_get_temp_dir(), ['PATH' => '/usr/bin:/bin']);
    if (!is_resource($proc)) return null;
    fwrite($pipes[0], $input);
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $out = ''; $deadline = microtime(true) + SHOGI_TIMEOUT;
    while (true) {
        $chunk = stream_get_contents($pipes[1]);
        if (is_string($chunk)) $out .= $chunk;
        stream_get_contents($pipes[2]);
        if (strlen($out) > 4 * 1024 * 1024) break;
        $status = proc_get_status($proc);
        if (!$status['running']) { $tail = stream_get_contents($pipes[1]); if (is_string($tail)) $out .= $tail; break; }
        if (microtime(true) > $deadline) break;
        $r = [$pipes[1]]; $w = null; $e = null;
        @stream_select($r, $w, $e, 0, 50000);
    }
    fclose($pipes[1]); fclose($pipes[2]);
    $status = proc_get_status($proc);
    if ($status['running']) proc_terminate($proc, 9);
    proc_close($proc);
    $res = json_decode($out, true);
    return is_array($res) ? $res : null;
}

/** Una partida nueva con sus ajustes. */
function shogiNewDoc(array $settings, ?array $old = null, ?string $start = null): array {
    $handicapStart = [
        'even' => '', 'lance' => 'lnsgkgsn1/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'bishop' => 'lnsgkgsnl/1r7/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'rook' => 'lnsgkgsnl/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'rook-lance' => 'lnsgkgsn1/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'two' => 'lnsgkgsnl/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'four' => '1nsgkgsn1/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
        'six' => '2sgkgs2/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    ];
    return [
        'v' => 1,
        'id' => bin2hex(random_bytes(8)),
        'settings' => $settings,
        'game' => ['start' => $start ?? $handicapStart[$settings['handicap']], 'moves' => []],
        'times' => [],
        'startedAt' => (int)floor(microtime(true) * 1000),
        'counted' => false,
        'stats' => $old['stats'] ?? ['wins' => 0, 'losses' => 0, 'draws' => 0],
    ];
}

/** Ajustes válidos a partir de lo que pide la persona (con valores por defecto). */
function shogiSettings(array $in, array $base = []): array {
    $mode = in_array($in['mode'] ?? null, ['ai', 'local'], true) ? $in['mode'] : ($base['mode'] ?? 'ai');
    $level = (int)($in['level'] ?? ($base['level'] ?? 2));
    $level = max(1, min(5, $level));
    $handicap = in_array($in['handicap'] ?? null, SHOGI_HANDICAPS, true) ? $in['handicap'] : ($base['handicap'] ?? 'even');
    $human = $in['side'] ?? ($base['human'] ?? 'b');
    if ($human === 'random') $human = random_int(0, 1) === 0 ? 'b' : 'w';
    if (!in_array($human, ['b', 'w'], true)) $human = 'b';
    // Con ventaja contra la IA, la IA es quien da la ventaja (gote, sin esas piezas) y la persona juega con sente.
    if ($mode === 'ai' && $handicap !== 'even') $human = 'b';
    return ['mode' => $mode, 'level' => $level, 'human' => $human, 'handicap' => $handicap];
}

function shogiFile(string $owner): string {
    $dir = __DIR__ . '/data_storage/shogi';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $owner) . '.json';
}

function shogiLoad(string $owner): ?array {
    $raw = sharedKvEnabled() ? sharedKvGet(SHOGI_NS, $owner) : (is_file(shogiFile($owner)) ? (string)file_get_contents(shogiFile($owner)) : null);
    $doc = $raw !== null ? json_decode($raw, true) : null;
    return is_array($doc) && ($doc['v'] ?? 0) === 1 ? $doc : null;
}

/**
 * Guarda la partida solo si no cambió desde que se leyó (mismo id y mismo número de jugadas): así dos pestañas o un doble clic
 * no se pisan. Devuelve false si cambió.
 */
function shogiSave(string $owner, array $doc, ?array $expected): bool {
    $json = (string)json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $same = function (?string $raw) use ($expected): bool {
        $cur = $raw !== null ? json_decode($raw, true) : null;
        if ($expected === null) return !is_array($cur);
        return is_array($cur) && ($cur['id'] ?? null) === $expected['id'] && count($cur['game']['moves'] ?? []) === count($expected['game']['moves'])
            && ($cur['game']['ending'] ?? null) == ($expected['game']['ending'] ?? null);
    };
    if (sharedKvEnabled()) {
        $ok = false;
        sharedKvUpdate(SHOGI_NS, $owner, function (?string $raw) use ($same, $json, &$ok) {
            if (!$same($raw)) return ['keep'];
            $ok = true;
            return ['write', $json];
        }, true);
        return $ok;
    }
    $h = fopen(shogiFile($owner), 'c+');
    if ($h === false) return false;
    try {
        flock($h, LOCK_EX);
        $raw = (string)stream_get_contents($h);
        if (!$same($raw === '' ? null : $raw)) return false;
        ftruncate($h, 0); rewind($h); fwrite($h, $json); fflush($h);
        return true;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

/** Cuando una partida contra la IA termina, se cuenta una sola vez en las estadísticas (desde el lado de la persona). */
function shogiCount(array &$doc, array $state): void {
    if (!empty($doc['counted']) || ($state['status'] ?? 'playing') === 'playing' || ($doc['settings']['mode'] ?? '') !== 'ai') return;
    $doc['counted'] = true;
    $winner = (string)($state['winner'] ?? '');
    if ($winner === '') $doc['stats']['draws']++;
    elseif ($winner === $doc['settings']['human']) $doc['stats']['wins']++;
    else $doc['stats']['losses']++;
}

/** Lo que recibe la interfaz. */
function shogiView(array $doc, array $state, array $extra = []): array {
    $s = $doc['settings'];
    return [
        'ok' => true,
        'id' => $doc['id'],
        'settings' => $s + ['levelName' => SHOGI_LEVELS[$s['level']] ?? ''],
        'state' => $state,
        'times' => array_values($doc['times']),
        'startedAt' => $doc['startedAt'],
        'serverNow' => (int)floor(microtime(true) * 1000),
        'stats' => $doc['stats'],
        'aiTurn' => $s['mode'] === 'ai' && ($state['status'] ?? '') === 'playing' && ($state['side'] ?? '') !== $s['human'],
    ] + $extra;
}
