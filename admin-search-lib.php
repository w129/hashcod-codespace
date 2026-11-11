<?php
declare(strict_types=1);

/**
 * Administrator search over every kind of request the platform receives (Solicitudes de IA, solicitudes de constancia, denuncias,
 * documentos subidos): retrieval-augmented, extractive, and entirely local.
 *
 * Pipeline (each stage can be switched off, which is how tests/eval/admin_search_eval.php measures what it adds):
 *   1. lexical     BM25 over normalized Spanish tokens: exact things (e-mails, numbers, file names) that embeddings blur.
 *   2. dense       cosine between the query and every request in a local multilingual embedding space (scripts/admin_search_engine.py).
 *   3. fusion      reciprocal rank fusion  RRF(d) = Σ 1 / (60 + rank_i(d)) : ranks, never incomparable scores.
 *   4. graph       requests are nodes; sharing an account, a file, a server or a contact is an edge with a cost. From the best
 *                  fused results a best-first search ordered by  f(n) = g(n) + h(n)  (A*: g = cost of the path of relations walked,
 *                  h = 1 − relevance of n to the query, closed set, best g kept) reaches related requests that do not contain the
 *                  words. Iterative deepening bounds it: depth 0, then 1, then 2, stopping as soon as there are enough results.
 *   5. rerank      a local cross-encoder reads the query next to each of the best candidates and gives the final order.
 *   6. extractive  nothing is written by a model: each result shows the request's own passage with the matched words marked,
 *                  and why it is there (words, similarity, the relation path and its hops, where it is in its life cycle).
 * Life cycle: every kind has a small state graph; breadth-first search gives the fewest steps from a request's state to a
 * resolved one (0 = resolved), used by the «pendientes» filter and to flag requests waiting too long.
 *
 * Request text is written by users and by external agents: it is DATA. No model here follows instructions (there is no
 * generative step), and the browser renders passages as plain text with mark ranges, never as HTML.
 * Storage: the constancias database (shared by every replica), table admin_search_vectors (id, content hash, vector).
 */

require_once __DIR__ . '/constancia-lib.php';

const ADMIN_SEARCH_RRF_K = 60;
const ADMIN_SEARCH_SEEDS = 12;         // fused results the graph search starts from
const ADMIN_SEARCH_RERANK = 12;        // candidates the cross-encoder reads
const ADMIN_SEARCH_MAX_DEPTH = 2;      // relation hops (iterative deepening stops earlier when it has enough)
const ADMIN_SEARCH_STALE_DAYS = 7;     // an unresolved request older than this is flagged
/** Cost of walking one relation: the closer the tie, the cheaper. */
const ADMIN_SEARCH_EDGE_COST = ['account' => 0.09, 'file' => 0.09, 'server' => 0.14, 'contact' => 0.14];
const ADMIN_SEARCH_RANK_STEP = 0.08;   // g of a starting point: this much per position it had in the fusion
const ADMIN_SEARCH_H_WEIGHT = 0.6;     // weight of h = 1 − relevance against g (measured in tests/eval; 1.0 makes relations irrelevant)
const ADMIN_SEARCH_EDGE_LABEL = ['account' => 'misma cuenta', 'file' => 'mismo archivo', 'server' => 'mismo servidor', 'contact' => 'mismo contacto'];
const ADMIN_SEARCH_KINDS = ['ai' => 'Solicitud de IA', 'constancia' => 'Solicitud de constancia', 'report' => 'Denuncia', 'file' => 'Documento subido'];
/** Life cycle per kind: state => next states. A state without successors is resolved. */
const ADMIN_SEARCH_STATES = [
    'ai' => ['pending' => ['approved', 'rejected'], 'approved' => [], 'rejected' => []],
    'constancia' => ['pending' => ['issued', 'rejected'], 'issued' => [], 'rejected' => []],
    'report' => ['open' => ['actioned', 'dismissed'], 'actioned' => [], 'dismissed' => []],
    'file' => ['uploaded' => []],
];
const ADMIN_SEARCH_STOPWORDS = ['de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'del', 'un', 'una', 'por', 'con', 'para', 'que', 'se', 'su', 'al', 'lo', 'es', 'o', 'the', 'of', 'and', 'to', 'in', 'for', 'mi', 'me', 'sus', 'como', 'mas', 'pero', 'ya', 'le', 'ha', 'son', 'fue', 'esta', 'este', 'esto', 'sobre', 'entre', 'sin', 'muy'];

// ---------------------------------------------------------------- text

/** Lowercase, accents removed. */
function adminSearchFold(string $text): string {
    $text = mb_strtolower($text, 'UTF-8');
    return strtr($text, ['á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u', 'ñ' => 'n', 'à' => 'a', 'è' => 'e', 'ì' => 'i', 'ò' => 'o', 'ù' => 'u', 'ç' => 'c']);
}

/** A light Spanish stem: plurals and a few endings, so «pagos», «pago» and «pagado» meet. Never shorter than 3 letters. */
function adminSearchStem(string $t): string {
    if (strlen($t) < 4 || preg_match('/\d/', $t)) return $t;
    foreach (['amientos', 'imientos', 'aciones', 'amiento', 'imiento', 'acion', 'adores', 'ador', 'ados', 'adas', 'idos', 'idas', 'ando', 'iendo', 'ado', 'ada', 'ido', 'ida', 'es', 'os', 'as', 's', 'o', 'a', 'e'] as $suffix) {
        if (str_ends_with($t, $suffix) && strlen($t) - strlen($suffix) >= 3) return substr($t, 0, -strlen($suffix));
    }
    return $t;
}

/**
 * Tokens for the lexical index. Words are stemmed; things that must match exactly (e-mails, identifiers, numbers with separators)
 * are kept whole as well as split, so «ana@example.com», «ana» and «example» all find the same request.
 */
function adminSearchTokens(string $text): array {
    $folded = adminSearchFold($text);
    $tokens = [];
    preg_match_all('/[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+|[a-z0-9]+(?:[-_.][a-z0-9]+)+|[a-z0-9]+/', $folded, $m);
    foreach ($m[0] as $raw) {
        $parts = preg_split('/[^a-z0-9]+/', $raw, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if (count($parts) > 1) $tokens[] = $raw;   // the exact form
        foreach ($parts as $p) {
            if (strlen($p) < 2 || in_array($p, ADMIN_SEARCH_STOPWORDS, true)) continue;
            $tokens[] = adminSearchStem($p);
        }
    }
    return $tokens;
}

// ---------------------------------------------------------------- documents

/** One searchable request. $fields are [label => text] shown as passages; $keys tie it to other requests in the graph. */
function adminSearchDoc(string $kind, string $id, string $title, array $fields, string $status, int $createdAt, array $keys, string $view): array {
    $fields = array_filter(array_map(fn($v) => trim((string)$v), $fields), fn($v) => $v !== '');
    $text = ADMIN_SEARCH_KINDS[$kind] . '. ' . $title . '. ' . implode('. ', array_map(fn($k, $v) => $k . ': ' . $v, array_keys($fields), $fields));
    $keys = array_filter(array_map(fn($v) => adminSearchFold(trim((string)$v)), $keys), fn($v) => $v !== '');
    return ['id' => $kind . ':' . $id, 'kind' => $kind, 'title' => $title, 'fields' => $fields, 'text' => mb_substr($text, 0, 4000), 'status' => $status,
        'createdAt' => $createdAt, 'keys' => $keys, 'view' => $view, 'hash' => hash('sha256', $text)];
}

/** Every request the administrator can see, from the platform's own stores. A source that fails is skipped and named in $problems. */
function adminSearchCollect(array &$problems = []): array {
    $docs = [];
    $try = static function (string $name, callable $load) use (&$docs, &$problems): void {
        try { foreach ($load() as $doc) $docs[$doc['id']] = $doc; } catch (Throwable $e) { $problems[] = $name; error_log('[admin-search] source ' . $name . ' failed'); }
    };
    $try('Solicitudes de IA', static function (): array {
        require_once __DIR__ . '/ai-access-lib.php';
        return array_map(fn($r) => adminSearchDoc('ai', (string)$r['id'], 'Acceso para ' . ($r['agent'] ?? 'agente') . ' · ' . ($r['email'] ?? ''),
            ['Correo' => $r['email'] ?? '', 'Agente' => $r['agent'] ?? '', 'Tarea' => $r['task'] ?? '', 'Plan' => $r['plan'] ?? '', 'Referencia' => $r['reference'] ?? '', 'Contacto' => $r['contact'] ?? '', 'Nota' => $r['note'] ?? ''],
            (string)($r['status'] ?? 'pending'), (int)($r['createdAt'] ?? 0), ['account' => $r['email'] ?? '', 'contact' => $r['contact'] ?? ''], 'solicitudes-ia'), array_filter(aiAccessAll(), fn($r) => is_string($r['id'] ?? null)));
    });
    $try('Solicitudes de constancia', static function (): array {
        require_once __DIR__ . '/constancia-requests.php';
        return array_map(static function (array $r): array {
            $p = is_array($r['payload'] ?? null) ? $r['payload'] : [];
            $names = array_map(fn($f) => is_array($f) ? (string)($f['name'] ?? $f['path'] ?? '') : '', is_array($p['manifest'] ?? null) ? array_slice($p['manifest'], 0, 20) : []);
            return adminSearchDoc('constancia', (string)$r['id'], 'Constancia de «' . ($r['assetName'] ?? '') . '»',
                ['Titular' => $p['holderName'] ?? '', 'Correo' => $r['ownerEmail'] ?? '', 'Obra' => $r['assetName'] ?? '', 'Versión' => $r['version'] ?? '', 'Descripción' => $p['description'] ?? '', 'Tipo' => $p['assetType'] ?? '',
                    'Licencia' => $p['license'] ?? '', 'Archivos' => implode(', ', array_filter($names)), 'Número' => $r['number'] ?? '', 'Motivo' => $r['reason'] ?? ''],
                (string)$r['status'], (int)$r['createdAt'], ['account' => $r['ownerEmail'] ?? '', 'file' => $r['assetName'] ?? ''], 'constancias');
        }, constanciaRequestsQueue(constanciaDb()));
    });
    $try('Denuncias', static function (): array {
        require_once __DIR__ . '/hashcod-nodes-lib.php';
        return array_map(static function (array $r): array {
            $server = is_array($r['server'] ?? null) ? $r['server'] : [];
            return adminSearchDoc('report', (string)$r['id'], 'Denuncia: ' . ($r['reasonLabel'] ?? $r['reason'] ?? ''),
                ['Motivo' => $r['reasonLabel'] ?? '', 'Detalles' => $r['details'] ?? '', 'Dirección' => $r['url'] ?? '', 'Contacto' => $r['contact'] ?? '', 'Servidor' => $server['name'] ?? '', 'Dueño del servidor' => $server['ownerEmail'] ?? '', 'Resolución' => $r['resolution'] ?? ''],
                (string)($r['status'] ?? 'open'), (int)($r['createdAt'] ?? 0), ['account' => $server['ownerEmail'] ?? '', 'server' => $server['id'] ?? '', 'contact' => $r['contact'] ?? ''], 'denuncias');
        }, hnodesAdminReports()['reports'] ?? []);
    });
    $try('Documentos subidos', static function (): array {
        require_once __DIR__ . '/admin-files-lib.php';
        $list = adminFilesList();
        if (empty($list['ok'])) throw new RuntimeException('files');
        return array_map(static function (array $f): array {
            $u = is_array($f['uploader'] ?? null) ? $f['uploader'] : [];
            return adminSearchDoc('file', (string)$f['id'], 'Documento «' . ($f['name'] ?? '') . '»',
                ['Archivo' => $f['name'] ?? '', 'Tipo' => $f['type'] ?? '', 'Subido por' => $u['name'] ?? '', 'Correo' => $u['email'] ?? '', 'Teléfono' => $u['phone'] ?? '', 'Nota' => $u['note'] ?? ''],
                'uploaded', (int)(strtotime((string)($f['uploadedAt'] ?? '')) ?: 0), ['account' => $u['email'] ?? '', 'file' => $f['name'] ?? ''], 'revisar-solicitudes');
        }, $list['files']);
    });
    return array_values($docs);
}

// ---------------------------------------------------------------- lexical: BM25

/** Okapi BM25 (k1 = 1.2, b = 0.75). Returns [index => score] for documents that share at least one token with the query. */
function adminSearchBm25(array $docTokens, array $queryTokens): array {
    $n = count($docTokens);
    if ($n === 0 || !$queryTokens) return [];
    $df = []; $lengths = []; $tf = [];
    foreach ($docTokens as $i => $tokens) {
        $lengths[$i] = count($tokens);
        $tf[$i] = array_count_values($tokens);
        foreach ($tf[$i] as $t => $_) $df[$t] = ($df[$t] ?? 0) + 1;
    }
    $avg = max(1.0, array_sum($lengths) / $n);
    $scores = [];
    foreach (array_unique($queryTokens) as $t) {
        if (!isset($df[$t])) continue;
        $idf = log(1 + ($n - $df[$t] + 0.5) / ($df[$t] + 0.5));
        foreach ($tf as $i => $counts) {
            if (!isset($counts[$t])) continue;
            $f = $counts[$t];
            $scores[$i] = ($scores[$i] ?? 0.0) + $idf * ($f * 2.2) / ($f + 1.2 * (1 - 0.75 + 0.75 * $lengths[$i] / $avg));
        }
    }
    arsort($scores);
    return $scores;
}

// ---------------------------------------------------------------- fusion

/** Reciprocal rank fusion of ranked lists ([index, …] best first). Returns [index => score], best first. */
function adminSearchRrf(array $lists): array {
    $scores = [];
    foreach ($lists as $list) {
        $rank = 0;
        foreach ($list as $i) { $rank++; $scores[$i] = ($scores[$i] ?? 0.0) + 1.0 / (ADMIN_SEARCH_RRF_K + $rank); }
    }
    arsort($scores);
    return $scores;
}

// ---------------------------------------------------------------- graph of related requests

/** [index => [[neighbour, relation, cost], …]]. A value shared by too many requests (a hub) ties nothing together and is skipped. */
function adminSearchGraph(array $docs): array {
    $groups = [];
    foreach ($docs as $i => $doc) foreach ($doc['keys'] as $relation => $value) {
        if (!isset(ADMIN_SEARCH_EDGE_COST[$relation])) continue;
        $groups[$relation . '|' . $value][] = $i;
    }
    $edges = [];
    foreach ($groups as $key => $members) {
        if (count($members) < 2 || count($members) > 40) continue;
        $relation = strstr($key, '|', true);
        // a tie shared by many requests says less about each pair: its cost grows with the size of the group
        $cost = ADMIN_SEARCH_EDGE_COST[$relation] * (1 + log(count($members) - 1, 8));
        foreach ($members as $a) foreach ($members as $b) if ($a !== $b) $edges[$a][] = [$b, $relation, $cost];
    }
    return $edges;
}

/**
 * Best-first search ordered by f(n) = g(n) + h(n), limited to $maxDepth relation hops.
 *   $seeds  [index => g0]  where the search starts and what reaching each start already cost
 *   $h      [index => h]   estimated remaining cost: 1 − relevance of that request to the query (0 = exactly what was asked)
 * Keeps the best g found for every node (a cheaper path found later replaces the old one) and never expands a closed node again.
 * Returns [index => ['f', 'g', 'depth', 'parent' => index|null, 'relation' => string|null]] in the order nodes were closed (ascending f
 * along each path).
 */
function adminSearchAStar(array $edges, array $seeds, array $h, int $maxDepth): array {
    $open = new SplPriorityQueue();
    $open->setExtractFlags(SplPriorityQueue::EXTR_DATA);
    $best = [];
    $serial = PHP_INT_MAX;
    foreach ($seeds as $i => $g0) {
        $best[$i] = ['g' => (float)$g0, 'depth' => 0, 'parent' => null, 'relation' => null];
        $open->insert([$i, (float)$g0], [-((float)$g0 + ($h[$i] ?? 1.0)), $serial--]);
    }
    $closed = [];
    while (!$open->isEmpty()) {
        [$i, $g] = $open->extract();
        if (isset($closed[$i]) || $g > $best[$i]['g'] + 1e-12) continue;   // an outdated entry: a better path was queued later
        $closed[$i] = $best[$i] + ['f' => $best[$i]['g'] + ($h[$i] ?? 1.0)];
        if ($best[$i]['depth'] >= $maxDepth) continue;
        foreach ($edges[$i] ?? [] as [$j, $relation, $cost]) {
            if (isset($closed[$j])) continue;
            $candidate = $g + $cost;
            if (!isset($best[$j]) || $candidate < $best[$j]['g'] - 1e-12) {
                $best[$j] = ['g' => $candidate, 'depth' => $best[$i]['depth'] + 1, 'parent' => $i, 'relation' => $relation];
                $open->insert([$j, $candidate], [-($candidate + ($h[$j] ?? 1.0)), $serial--]);
            }
        }
    }
    return $closed;
}

/**
 * Iterative deepening over the relation graph: depth 0 (the seeds alone), then 1 hop, then 2…, stopping at the first depth whose
 * $want best nodes (lowest f) are the same as the previous depth's — walking further no longer changes the answer — or at $maxDepth.
 * Returns ['nodes' => adminSearchAStar result, 'depth' => the deepest level that still changed the answer].
 */
function adminSearchDeepen(array $edges, array $seeds, array $h, int $want, int $maxDepth = ADMIN_SEARCH_MAX_DEPTH): array {
    $best = static function (array $nodes) use ($want): array {
        uasort($nodes, fn($a, $b) => $a['f'] <=> $b['f']);
        return array_slice(array_keys($nodes), 0, $want);
    };
    $nodes = adminSearchAStar($edges, $seeds, $h, 0);
    $used = 0;
    for ($depth = 1; $depth <= $maxDepth; $depth++) {
        $next = adminSearchAStar($edges, $seeds, $h, $depth);
        if ($best($next) === $best($nodes)) break;
        $nodes = $next; $used = $depth;
    }
    return ['nodes' => $nodes, 'depth' => $used];
}

// ---------------------------------------------------------------- life cycle (breadth-first search)

/** Fewest transitions from $state to a resolved state of that kind's life cycle (0 = already resolved), or null when unknown. */
function adminSearchStepsToResolve(string $kind, string $state): ?int {
    $graph = ADMIN_SEARCH_STATES[$kind] ?? null;
    if ($graph === null || !isset($graph[$state])) return null;
    $queue = [[$state, 0]]; $seen = [$state => true];
    while ($queue) {
        [$s, $d] = array_shift($queue);
        if ($graph[$s] === []) return $d;
        foreach ($graph[$s] as $next) if (!isset($seen[$next]) && isset($graph[$next])) { $seen[$next] = true; $queue[] = [$next, $d + 1]; }
    }
    return null;
}

// ---------------------------------------------------------------- local models (scripts/admin_search_engine.py)

function adminSearchSocket(): string {
    $override = (string)getenv('ADMIN_SEARCH_SOCKET');
    if ($override !== '') return $override;
    return sys_get_temp_dir() . '/hashcod-admin-search-' . (function_exists('posix_geteuid') ? posix_geteuid() : 0) . '.sock';
}
function adminSearchPython(): string { return (string)(getenv('ADMIN_SEARCH_PYTHON') ?: '/opt/rag-py/bin/python'); }
function adminSearchModelsInstalled(): bool { return is_executable(adminSearchPython()) && is_dir((string)(getenv('ADMIN_SEARCH_MODELS') ?: '/opt/rag-models')); }

/**
 * One request to the model daemon. If it is not running it is started (detached, it loads the models and then opens its socket)
 * and null is returned at once: this request goes on without the models and the next one finds them ready. PHP never waits for
 * a model to load.
 */
function adminSearchEngine(array $request, float $timeout = 20.0): ?array {
    static $down = false;
    if ($down) return null;
    $path = adminSearchSocket();
    $socket = @stream_socket_client('unix://' . $path, $errno, $error, 1.0);
    if ($socket === false) {
        $down = true;
        if (adminSearchModelsInstalled()) {
            $lock = $path . '.starting';
            if (!is_file($lock) || filemtime($lock) < time() - 60) {   // one start per minute at most
                @touch($lock);
                $cmd = [adminSearchPython(), __DIR__ . '/scripts/admin_search_engine.py', 'serve', $path];
                if (is_executable('/usr/bin/setsid')) array_unshift($cmd, '/usr/bin/setsid');
                @proc_open($cmd, [['file', '/dev/null', 'r'], ['file', '/dev/null', 'w'], ['file', '/dev/null', 'w']], $pipes, __DIR__,
                    ['PATH' => '/usr/local/bin:/usr/bin:/bin', 'HOME' => sys_get_temp_dir(), 'HF_HUB_OFFLINE' => '1', 'ADMIN_SEARCH_MODELS' => (string)(getenv('ADMIN_SEARCH_MODELS') ?: '/opt/rag-models'),
                        'ADMIN_SEARCH_RERANK' => (string)(getenv('ADMIN_SEARCH_RERANK') ?: '1'), 'ADMIN_SEARCH_THREADS' => (string)(getenv('ADMIN_SEARCH_THREADS') ?: '2'), 'ADMIN_SEARCH_IDLE' => (string)(getenv('ADMIN_SEARCH_IDLE') ?: '900')]);
            }
        }
        return null;
    }
    stream_set_timeout($socket, (int)$timeout, (int)(($timeout - (int)$timeout) * 1e6));
    fwrite($socket, json_encode($request, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
    $line = '';
    while (!str_ends_with($line, "\n") && !feof($socket)) { $chunk = fgets($socket, 1048576); if ($chunk === false) break; $line .= $chunk; }
    fclose($socket);
    $data = json_decode($line, true);
    if (!is_array($data) || empty($data['ok'])) { if (!is_array($data)) $down = true; return null; }
    return $data;
}

function adminSearchPack(array $vector): string { return base64_encode(pack('g*', ...$vector)); }
function adminSearchUnpack(string $packed): array { $raw = base64_decode($packed, true); return $raw === false || $raw === '' ? [] : array_values(unpack('g*', $raw)); }

/**
 * Vectors for the documents, from the shared table when their text has not changed and from the embedding model otherwise.
 * Returns [doc id => vector]; empty when the model is not available (the search then runs without the dense stage).
 */
function adminSearchVectors(array $docs, ?callable $engine = null): array {
    $engine ??= 'adminSearchEngine';
    try {
        $pdo = constanciaDb();
        $pdo->exec('CREATE TABLE IF NOT EXISTS admin_search_vectors (id TEXT PRIMARY KEY, hash TEXT NOT NULL, vec TEXT NOT NULL, updated_at BIGINT NOT NULL)');
        $stored = [];
        foreach ($pdo->query('SELECT id, hash, vec FROM admin_search_vectors')->fetchAll(PDO::FETCH_ASSOC) as $row) $stored[$row['id']] = $row;
    } catch (Throwable $e) { return []; }
    $vectors = []; $missing = [];
    foreach ($docs as $doc) {
        if (isset($stored[$doc['id']]) && hash_equals($stored[$doc['id']]['hash'], $doc['hash'])) $vectors[$doc['id']] = adminSearchUnpack($stored[$doc['id']]['vec']);
        else $missing[] = $doc;
    }
    foreach (array_chunk($missing, 48) as $batch) {
        $out = $engine(['op' => 'embed', 'kind' => 'passage', 'texts' => array_map(fn($d) => $d['text'], $batch)], 60.0);
        if (!is_array($out) || count($out['vectors'] ?? []) !== count($batch)) break;   // model not ready: keep what is already known
        foreach ($batch as $k => $doc) {
            $vectors[$doc['id']] = $out['vectors'][$k];
            try {
                $pdo->prepare('DELETE FROM admin_search_vectors WHERE id = ?')->execute([$doc['id']]);
                $pdo->prepare('INSERT INTO admin_search_vectors (id, hash, vec, updated_at) VALUES (?, ?, ?, ?)')->execute([$doc['id'], $doc['hash'], adminSearchPack($out['vectors'][$k]), time()]);
            } catch (Throwable $e) { /* another replica stored it first */ }
        }
    }
    $known = array_flip(array_map(fn($d) => $d['id'], $docs));
    foreach ($stored as $id => $_) if (!isset($known[$id])) { try { $pdo->prepare('DELETE FROM admin_search_vectors WHERE id = ?')->execute([$id]); } catch (Throwable $e) { /* best effort */ } }
    return $vectors;
}

function adminSearchDot(array $a, array $b): float {
    $s = 0.0; $n = min(count($a), count($b));
    for ($i = 0; $i < $n; $i++) $s += $a[$i] * $b[$i];
    return $s;
}

// ---------------------------------------------------------------- extractive answer

/** The field of the request that best answers the query, with the character ranges of the matched words (for <mark>, never HTML). */
function adminSearchPassage(array $doc, array $queryStems): array {
    $bestLabel = ''; $bestText = ''; $bestMarks = []; $bestScore = -1;
    foreach ($doc['fields'] as $label => $text) {
        $marks = [];
        if (preg_match_all('/[\p{L}\p{N}][\p{L}\p{N}._+@-]*/u', $text, $m, PREG_OFFSET_CAPTURE)) {
            foreach ($m[0] as [$word, $byte]) {
                $hit = false;
                foreach (adminSearchTokens($word) as $t) if (isset($queryStems[$t])) { $hit = true; break; }
                if ($hit) $marks[] = [mb_strlen(substr($text, 0, $byte), 'UTF-8'), mb_strlen($word, 'UTF-8')];
            }
        }
        $score = count($marks) * 10 + min(9, intdiv(mb_strlen($text), 40));   // matches first, then the field that says the most
        if ($score > $bestScore) { $bestScore = $score; $bestLabel = $label; $bestText = $text; $bestMarks = $marks; }
    }
    if (mb_strlen($bestText) > 320) {   // a window around the first match
        $start = max(0, ($bestMarks[0][0] ?? 0) - 90);
        $bestText = ($start > 0 ? '…' : '') . mb_substr($bestText, $start, 300) . '…';
        $shift = $start - ($start > 0 ? 1 : 0);
        $bestMarks = array_values(array_filter(array_map(fn($r) => [$r[0] - $shift, $r[1]], $bestMarks), fn($r) => $r[0] >= 0 && $r[0] + $r[1] <= mb_strlen($bestText)));
    }
    return ['label' => $bestLabel, 'text' => $bestText, 'marks' => $bestMarks];
}

// ---------------------------------------------------------------- the search

/**
 * $options: kinds (array|null), open (bool: only unresolved), limit, and the stage switches lexical/dense/graph/rerank (default on).
 * $docs and $engine are injectable for tests and for the evaluation.
 * Returns ['results' => [...], 'stages' => what actually ran, 'total' => documents searched, 'depth' => relation hops used].
 */
function adminSearchRun(string $query, array $options = [], ?array $docs = null, ?callable $engine = null): array {
    $engine ??= 'adminSearchEngine';
    $problems = [];
    $docs ??= adminSearchCollect($problems);
    $query = trim(mb_substr($query, 0, 300));
    $on = static fn(string $stage): bool => ($options[$stage] ?? true) !== false;
    $limit = max(1, min(50, (int)($options['limit'] ?? 12)));
    $stages = ['lexical' => false, 'dense' => false, 'graph' => false, 'rerank' => false];
    $now = (int)($options['now'] ?? time());

    $steps = []; $allowed = [];
    foreach ($docs as $i => $doc) {
        $steps[$i] = adminSearchStepsToResolve($doc['kind'], $doc['status']);
        $allowed[$i] = (empty($options['kinds']) || in_array($doc['kind'], (array)$options['kinds'], true)) && (empty($options['open']) || ($steps[$i] ?? 1) > 0);
    }
    $decorate = static function (int $i, array $extra) use ($docs, $steps, $now): array {
        $doc = $docs[$i];
        $age = $doc['createdAt'] > 0 ? intdiv(max(0, $now - $doc['createdAt']), 86400) : null;
        return ['id' => $doc['id'], 'kind' => $doc['kind'], 'kindLabel' => ADMIN_SEARCH_KINDS[$doc['kind']], 'title' => $doc['title'], 'status' => $doc['status'], 'createdAt' => $doc['createdAt'],
            'view' => $doc['view'], 'stepsToResolve' => $steps[$i], 'stale' => ($steps[$i] ?? 0) > 0 && $age !== null && $age >= ADMIN_SEARCH_STALE_DAYS, 'ageDays' => $age] + $extra;
    };
    if ($query === '') {   // no question: the newest requests, unresolved first
        $order = array_keys(array_filter($allowed));
        usort($order, fn($a, $b) => [($steps[$b] ?? 0) > 0, $docs[$b]['createdAt']] <=> [($steps[$a] ?? 0) > 0, $docs[$a]['createdAt']]);
        return ['results' => array_map(fn($i) => $decorate($i, ['score' => 0.0, 'passage' => adminSearchPassage($docs[$i], []), 'why' => []]), array_slice($order, 0, $limit)),
            'stages' => $stages, 'total' => count($docs), 'depth' => 0, 'problems' => $problems];
    }

    // 1. lexical
    $queryTokens = adminSearchTokens($query);
    $lexical = [];
    if ($on('lexical')) { $lexical = adminSearchBm25(array_map(fn($d) => adminSearchTokens($d['text']), $docs), $queryTokens); $stages['lexical'] = true; }
    // 2. dense
    $dense = []; $vectors = [];
    if ($on('dense') && $docs) {
        $vectors = adminSearchVectors($docs, $engine);
        $q = $vectors ? $engine(['op' => 'embed', 'kind' => 'query', 'texts' => [$query]]) : null;
        if (is_array($q) && isset($q['vectors'][0])) {
            foreach ($docs as $i => $doc) if (isset($vectors[$doc['id']])) $dense[$i] = adminSearchDot($q['vectors'][0], $vectors[$doc['id']]);
            arsort($dense);
            $stages['dense'] = count($dense) > 0;
        }
    }
    // 3. fusion
    $fused = adminSearchRrf(array_filter([array_keys($lexical), array_slice(array_keys($dense), 0, 50)]));
    if (!$fused) return ['results' => [], 'stages' => $stages, 'total' => count($docs), 'depth' => 0, 'problems' => $problems];

    // relevance of every request to the query in [0, 1]: the best of its lexical and its dense standing (each scaled by its own top)
    $topLex = $lexical ? max($lexical) : 0.0;
    $denseValues = array_values($dense); $hi = $denseValues ? max($denseValues) : 0.0; $lo = $denseValues ? min($denseValues) : 0.0;
    $relevance = [];
    foreach ($docs as $i => $_) {
        $l = $topLex > 0 ? ($lexical[$i] ?? 0.0) / $topLex : 0.0;
        $d = isset($dense[$i]) && $hi > $lo ? ($dense[$i] - $lo) / ($hi - $lo) : 0.0;
        $relevance[$i] = max($l, $d);
    }

    // 4. graph: best-first by f = g + h from the best fused results, with iterative deepening
    $rank = 0; $seeds = [];
    $step = ADMIN_SEARCH_RANK_STEP;
    foreach (array_slice(array_keys($fused), 0, ADMIN_SEARCH_SEEDS) as $i) $seeds[$i] = $step * $rank++;   // a seed's own cost: where it stood in the fusion
    $h = array_map(fn($r) => ADMIN_SEARCH_H_WEIGHT * (1.0 - $r), $relevance);
    $depth = 0; $nodes = [];
    if ($on('graph')) {
        $deepened = adminSearchDeepen(adminSearchGraph($docs), $seeds, $h, $limit);
        $nodes = $deepened['nodes']; $depth = $deepened['depth']; $stages['graph'] = true;
    } else foreach ($seeds as $i => $g) $nodes[$i] = ['f' => $g + $h[$i], 'g' => $g, 'depth' => 0, 'parent' => null, 'relation' => null];
    // every fused result is a candidate too (the seeds are only where the graph walk starts)
    $r = 0;
    foreach (array_keys($fused) as $i) { if (!isset($nodes[$i])) $nodes[$i] = ['f' => $step * $r + $h[$i], 'g' => $step * $r, 'depth' => 0, 'parent' => null, 'relation' => null]; $r++; }

    $candidates = array_keys(array_filter($nodes, fn($n, $i) => $allowed[$i], ARRAY_FILTER_USE_BOTH));
    usort($candidates, fn($a, $b) => $nodes[$a]['f'] <=> $nodes[$b]['f']);
    $score = [];
    foreach ($candidates as $k => $i) $score[$i] = 1.0 / (1.0 + $nodes[$i]['f']);

    // 5. rerank: the cross-encoder reads the query next to each of the best candidates and reorders the ones that are there for
    // what they say. A request that is there because of a relation (reached through the graph) has none of the words, so the
    // cross-encoder would drop it: it keeps the place the graph search gave it. Candidates not read stay behind, in their order.
    $rerank = [];
    if ($on('rerank') && $candidates) {
        $top = array_slice($candidates, 0, ADMIN_SEARCH_RERANK);
        $out = $engine(['op' => 'rerank', 'query' => $query, 'docs' => array_map(fn($i) => mb_substr($docs[$i]['text'], 0, 700), $top)], 30.0);
        if (is_array($out) && count($out['scores'] ?? []) === count($top)) {
            foreach ($top as $k => $i) $rerank[$i] = (float)$out['scores'][$k];
            $direct = array_values(array_filter($top, fn($i) => $nodes[$i]['parent'] === null));
            usort($direct, fn($a, $b) => $rerank[$b] <=> $rerank[$a]);
            $next = 0;
            foreach ($top as $k => $i) {
                $winner = $nodes[$i]['parent'] === null ? $direct[$next++] : $i;
                $score[$winner] = 2.0 - $k / count($top);   // above every candidate that was not read
            }
            foreach ($rerank as $i => $logit) $rerank[$i] = 1.0 / (1.0 + exp(-$logit));
            $stages['rerank'] = true;
        }
    }
    arsort($score);

    // 6. extractive results
    $stems = array_flip($queryTokens);
    $results = [];
    foreach (array_slice(array_keys($score), 0, $limit) as $i) {
        $why = [];
        $matched = [];   // the request's own words that met the question (as written there, not their stems)
        if (preg_match_all('/[\p{L}\p{N}][\p{L}\p{N}._+@-]*/u', $docs[$i]['text'], $words)) foreach ($words[0] as $word) {
            foreach (adminSearchTokens($word) as $t) if (isset($stems[$t])) { $matched[mb_strtolower(rtrim($word, '.'), 'UTF-8')] = true; break; }
        }
        if ($matched) $why[] = ['type' => 'words', 'text' => 'Coincide: ' . implode(', ', array_slice(array_keys($matched), 0, 6))];
        if (isset($dense[$i])) $why[] = ['type' => 'semantic', 'text' => 'Similitud ' . number_format($dense[$i], 2, ',', '')];
        $path = []; $at = $i;
        while (($nodes[$at]['parent'] ?? null) !== null && count($path) < 4) { $path[] = ['relation' => ADMIN_SEARCH_EDGE_LABEL[$nodes[$at]['relation']] ?? '', 'title' => $docs[$nodes[$at]['parent']]['title'], 'id' => $docs[$nodes[$at]['parent']]['id']]; $at = $nodes[$at]['parent']; }
        if ($path) $why[] = ['type' => 'graph', 'text' => ucfirst($path[0]['relation']) . ' que «' . $path[0]['title'] . '» · ' . count($path) . (count($path) === 1 ? ' salto' : ' saltos'), 'path' => $path];
        if (isset($rerank[$i])) $why[] = ['type' => 'rerank', 'text' => 'Lectura completa ' . number_format($rerank[$i], 2, ',', '')];
        $results[] = $decorate($i, ['score' => round($score[$i], 4), 'hops' => $nodes[$i]['depth'], 'passage' => adminSearchPassage($docs[$i], $stems), 'why' => $why]);
    }
    return ['results' => $results, 'stages' => $stages, 'total' => count($docs), 'depth' => $depth, 'problems' => $problems];
}

/** POST /api/admin/search (behind adminRequire()). Body: {"q": "...", "kinds": ["ai", ...], "open": bool}. */
function adminSearchApi(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Método no permitido.']); return; }
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($in) || !is_string($in['q'] ?? '')) { http_response_code(400); echo json_encode(['ok' => false, 'error' => 'Solicitud no válida.'], JSON_UNESCAPED_UNICODE); return; }
    $kinds = array_values(array_intersect(is_array($in['kinds'] ?? null) ? $in['kinds'] : [], array_keys(ADMIN_SEARCH_KINDS)));
    // with admin-search-answer-lib.php loaded (the router does): the related words, and a second pass with them
    $run = function_exists('adminSearchRetrieve') ? 'adminSearchRetrieve' : 'adminSearchRun';
    $out = $run((string)($in['q'] ?? ''), ['kinds' => $kinds, 'open' => !empty($in['open']), 'limit' => 12]);
    // why the answer may be less than the full pipeline, so the page can say it instead of pretending
    $models = $out['stages']['dense'] || trim((string)($in['q'] ?? '')) === '' && @stream_socket_client('unix://' . adminSearchSocket(), $e, $s, 0.3) !== false ? 'ready' : (adminSearchModelsInstalled() ? 'loading' : 'absent');
    echo json_encode(['ok' => true, 'models' => $models, 'llm' => function_exists('adminSearchLlmReady') && adminSearchLlmReady(), 'kinds' => ADMIN_SEARCH_KINDS] + $out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}
