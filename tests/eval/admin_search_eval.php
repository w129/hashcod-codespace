<?php
declare(strict_types=1);

/**
 * Measures what every stage of the administrator's request search adds, on tests/fixtures/admin-search-corpus.php.
 *
 *   ADMIN_SEARCH_PYTHON=/path/to/venv/bin/python ADMIN_SEARCH_MODELS=/path/to/models php tests/eval/admin_search_eval.php
 *
 * Without the models it still runs and reports the lexical and graph configurations only.
 * Prints recall@5 (share of the expected requests found in the first five) and MRR (1 / position of the first expected one),
 * overall and per kind of question. Exit code 0 always: this is a measurement, the assertions live in tests/security/test-admin-search.php.
 */
putenv('HASHCOD_SEAL_DB=' . (getenv('HASHCOD_SEAL_DB') ?: sys_get_temp_dir() . '/admin-search-eval-' . getmypid() . '.sqlite'));
$fixture = require __DIR__ . '/../fixtures/admin-search-corpus.php';
require_once __DIR__ . '/../../admin-search-answer-lib.php';

$ready = false;
if (adminSearchModelsInstalled()) {
    adminSearchEngine(['op' => 'ping']);   // starts the daemon
    for ($i = 0; $i < 120 && !$ready; $i++) { usleep(500000); $ready = @stream_socket_client('unix://' . adminSearchSocket(), $e, $s, 0.5) !== false; }
}
// a fresh client per call: adminSearchEngine remembers "down" for the rest of a web request, which here would be the whole run
$engine = static function (array $request, float $timeout = 60.0) use ($ready): ?array {
    if (!$ready) return null;
    $socket = @stream_socket_client('unix://' . adminSearchSocket(), $e, $s, 2.0);
    if ($socket === false) return null;
    stream_set_timeout($socket, (int)$timeout);
    fwrite($socket, json_encode($request, JSON_UNESCAPED_UNICODE) . "\n");
    $line = ''; while (!str_ends_with($line, "\n") && !feof($socket)) { $chunk = fgets($socket, 1048576); if ($chunk === false) break; $line .= $chunk; }
    fclose($socket);
    $data = json_decode($line, true);
    return is_array($data) && !empty($data['ok']) ? $data : null;
};

$configs = ['solo palabras (BM25)' => ['dense' => false, 'graph' => false, 'rerank' => false], 'palabras + grafo' => ['dense' => false, 'rerank' => false],
    'palabras + grafo + relacionadas' => ['dense' => false, 'rerank' => false, 'expand' => true]];
if ($ready) $configs += [
    'solo significado (embeddings)' => ['lexical' => false, 'graph' => false, 'rerank' => false],
    'palabras + significado (RRF)' => ['graph' => false, 'rerank' => false],
    'RRF + grafo (A*, IDDFS)' => ['rerank' => false],
    'RRF + lectura completa' => ['graph' => false],
    'todo' => [],
    'todo + palabras relacionadas' => ['expand' => true],
];
if ($ready && getenv('EVAL_GRID')) { $configs = []; foreach (json_decode((string)getenv('EVAL_GRID'), true) as $name => $c) $configs[$name] = $c; }
echo $ready ? "Modelos locales: listos\n" : "Modelos locales: no disponibles (solo se miden palabras y grafo)\n";
echo count($fixture['docs']) . ' solicitudes, ' . count($fixture['queries']) . " preguntas\n\n";
printf("%-32s %8s %8s | %-10s %-10s %-10s | %s\n", 'configuración', 'recall@5', 'MRR', 'exactas', 'parafr.', 'relac.', 'ms/pregunta');
foreach ($configs as $name => $switches) {
    $recall = []; $mrr = []; $byType = []; $start = microtime(true);
    foreach ($fixture['queries'] as $query) {
        $run = !empty($switches['expand']) ? 'adminSearchRetrieve' : 'adminSearchRun';   // 'expand': second pass with the related words
        $out = $run($query['q'], $switches + ['limit' => 5, 'now' => $fixture['now']], $fixture['docs'], $engine);
        $ids = array_map(fn($r) => $r['id'], $out['results']);
        $found = count(array_intersect($query['expect'], $ids));
        $r = $found / min(5, count($query['expect']));
        $first = 0.0; foreach ($ids as $k => $id) if (in_array($id, $query['expect'], true)) { $first = 1 / ($k + 1); break; }
        $recall[] = $r; $mrr[] = $first; $byType[$query['type']][] = $r;
        if (getenv('EVAL_VERBOSE') && $r < 1) fwrite(STDERR, "[$name] {$query['q']} -> " . implode(' ', $ids) . ' (esperado ' . implode(' ', $query['expect']) . ")\n");
    }
    $avg = fn(array $a) => $a ? array_sum($a) / count($a) : 0.0;
    printf("%-32s %8.3f %8.3f | %-10.3f %-10.3f %-10.3f | %.0f\n", $name, $avg($recall), $avg($mrr), $avg($byType['exact'] ?? []), $avg($byType['paraphrase'] ?? []), $avg($byType['related'] ?? []),
        (microtime(true) - $start) * 1000 / count($fixture['queries']));
}
