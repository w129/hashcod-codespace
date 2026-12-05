<?php
declare(strict_types=1);
/**
 * GitDock: lo que gitdock calcula, portado a PHP para que el MCSI y el protocolo den los mismos resultados (docs/GITDOCK.md).
 * Fuente: el código de gitdock que subió la persona (D:\Nuevos Lanzamientos\id1), leído y reescrito aquí, no copiado ni ejecutado:
 * - Compuertas LongMemory (strict / historical / associative / world_grounded): services/kotlin-registry/.../Models.kt
 * - Búsqueda BM25 con facetas y fragmentos (k1 = 1.5, b = 0.75): services/rust-indexer/src/index.rs
 * - Paquete de contexto para agentes con tope de tokens (4 caracteres ≈ 1 token): services/ts-mcp-bridge/src/context.ts
 * - Skills (mercury-agent-skills/v1) y SKILL.md portable: services/ts-mcp-bridge/src/skills.ts
 * Los cuerpos sellados (bloque ```happier-e2ee) nunca se indexan ni se empaquetan: en su lugar va REDACTED.
 */
require_once __DIR__ . '/gitdock-lib.php';

const GD_REDACTED = '[Encrypted Happier E2EE Payload]';
const GD_SEAL_RE = '/```happier-e2ee[ \t]*\n[\s\S]*?\n```/';
const GD_MODES = ['strict', 'historical', 'associative', 'world_grounded'];

function gdIsSealed(string $body): bool { return str_contains($body, '```happier-e2ee'); }
function gdSafeBody(string $body): string {
    $lf = str_replace("\r\n", "\n", $body);
    return gdIsSealed($lf) ? (string)preg_replace(GD_SEAL_RE, GD_REDACTED, $lf) : $lf;
}
function gdTime(?string $s): ?int {
    if ($s === null || $s === '') return null;
    $t = strtotime($s);
    return $t === false ? null : $t;
}
/** «as_of» de la petición → instante; vacío o no válido = ahora. */
function gdAsOf(string $s): int { return gdTime($s) ?? time(); }

/** La compuerta de LongMemory: ¿este recurso vale en este modo y en este instante? Con razones legibles. */
function gdGate(array $r, string $mode, int $asOf, bool $includePrivate = true): array {
    $privacy = (string)($r['privacy_level'] ?? 'public');
    if (!$includePrivate && ($privacy === 'private' || $privacy === 'sensitive')) {
        return ['allowed' => false, 'label' => 'privacy-denied', 'reasons' => ["privacy_level '$privacy' excluded when include_private=false"]];
    }
    $from = gdTime($r['valid_from'] ?? null); $to = gdTime($r['valid_to'] ?? null);
    $notYet = $from !== null && $asOf < $from;
    $expired = $to !== null && $asOf > $to;
    $sup = (string)($r['superseded_by'] ?? '');
    $conf = (float)($r['confidence'] ?? 1.0);
    $url = (string)($r['source_url'] ?? '');
    $external = preg_match('~^https?://~i', $url) === 1;
    $grounded = !empty($r['grounded']);
    switch ($mode) {
        case 'strict':
            $f = [];
            if ($sup !== '') $f[] = "superseded_by '$sup'";
            if ($conf < 0.7) $f[] = "confidence $conf < 0.7";
            if (!empty($r['requires_grounding']) && !$grounded && $url === '') $f[] = 'requires_grounding=true without grounded=true or source_url';
            if ($notYet) $f[] = "valid_from '{$r['valid_from']}' is after as_of";
            if ($expired) $f[] = "expired at valid_to '{$r['valid_to']}' before as_of";
            if ($f) return ['allowed' => false, 'label' => 'strict-rejected', 'reasons' => $f];
            $ok = ['confidence>=0.7', 'not-superseded'];
            if (!empty($r['requires_grounding'])) $ok[] = 'grounding-satisfied';
            if ($to !== null) $ok[] = 'within-validity-window';
            return ['allowed' => true, 'label' => 'strict-verified', 'reasons' => $ok];
        case 'historical':
            $f = [];
            if ($notYet) $f[] = "valid_from '{$r['valid_from']}' is after as_of";
            if ($expired) $f[] = "valid_to '{$r['valid_to']}' is before as_of";
            if ($f) return ['allowed' => false, 'label' => 'historical-rejected', 'reasons' => $f];
            return $sup !== '' ? ['allowed' => true, 'label' => 'superseded', 'reasons' => ['valid-at-as-of', "superseded_by '$sup'"]]
                : ['allowed' => true, 'label' => 'historical', 'reasons' => ['valid-at-as-of']];
        case 'associative':
            $ok = ['associative-recall'];
            if ($sup !== '') $ok[] = 'includes-superseded';
            if ($conf < 0.7) $ok[] = 'includes-low-confidence';
            if ($expired) $ok[] = 'includes-expired';
            return ['allowed' => true, 'label' => 'associative', 'reasons' => $ok];
        case 'world_grounded':
            if ($grounded || $external) {
                $ok = [];
                if ($grounded) $ok[] = 'grounded=true';
                if ($external) $ok[] = 'external-source-url';
                return ['allowed' => true, 'label' => 'world-grounded', 'reasons' => $ok];
            }
            return ['allowed' => false, 'label' => 'ungrounded-rejected', 'reasons' => ['world_grounded requires non-empty http(s):// source_url or grounded=true']];
    }
    throw new GdError('invalid_mode', "Unsupported recall mode '$mode' (expected one of strict, historical, associative, world_grounded)", 400);
}
function gdMode(string $m): string {
    if ($m === '') return 'strict';
    if (!in_array($m, GD_MODES, true)) throw new GdError('invalid_mode', "Unsupported recall mode '$m' (expected one of strict, historical, associative, world_grounded)", 400);
    return $m;
}

/** Filtros de categoría / lenguaje / origen (sin distinguir mayúsculas, como el indexador). */
function gdMatches(array $r, array $f): bool {
    foreach (['category' => 'category', 'language' => 'language', 'source_repo' => 'source_repo'] as $k => $field) {
        $want = trim((string)($f[$k] ?? ''));
        if ($want !== '' && strcasecmp((string)$r[$field], $want) !== 0) return false;
    }
    return true;
}

// ---- BM25 (services/rust-indexer/src/index.rs)
function gdTokens(string $text): array {
    preg_match_all('/[\p{L}\p{N}]+/u', mb_strtolower($text), $m);
    return $m[0];
}
function gdDocTokens(array $r): array {
    $title = gdTokens((string)$r['title']);
    $t = array_merge($title, $title, gdTokens((string)$r['id']));            // el título cuenta doble
    foreach ($r['tags'] as $tag) $t = array_merge($t, gdTokens((string)$tag));
    $t = array_merge($t, gdTokens((string)$r['category']), gdTokens((string)$r['language']), gdTokens((string)$r['source_repo']));
    foreach (explode("\n", gdSafeBody((string)$r['body'])) as $line) if (trim($line) !== GD_REDACTED) $t = array_merge($t, gdTokens($line));
    return $t;
}
function gdSnippet(array $r, array $terms): string {
    $body = trim(gdSafeBody((string)$r['body']));
    if ($body === '') return (string)$r['title'];
    if ($body === GD_REDACTED) return GD_REDACTED;
    $c = trim((string)preg_replace('/\s+/u', ' ', $body));
    $len = mb_strlen($c);
    if ($len <= 200) return $c;
    $lower = mb_strtolower($c); $pos = null;
    foreach ($terms as $term) { $p = mb_strpos($lower, $term); if ($p !== false) $pos = $pos === null ? $p : min($pos, $p); }
    $start = $pos === null ? 0 : max(0, $pos - 60);
    $end = min($start + 200, $len);
    if ($end === $len) $start = max(0, $end - 200);
    return ($start > 0 ? '...' : '') . mb_substr($c, $start, $end - $start) . ($end < $len ? '...' : '');
}
function gdSearch(array $resources, string $q, array $filters, ?string $mode = null, int $asOf = 0): array {
    $terms = array_values(array_unique(gdTokens($q)));
    $docs = []; $lens = []; $post = [];
    foreach (array_values($resources) as $i => $r) {
        $docs[$i] = $r;
        $toks = gdDocTokens($r);
        $lens[$i] = count($toks);
        foreach (array_count_values($toks) as $tok => $tf) $post[(string)$tok][] = [$i, $tf];
    }
    $n = count($docs);
    $avg = $n ? max(1.0, array_sum($lens) / $n) : 1.0;
    $ok = function (int $i) use ($docs, $filters, $mode, $asOf) {
        return gdMatches($docs[$i], $filters) && ($mode === null || gdGate($docs[$i], $mode, $asOf)['allowed']);
    };
    $scored = [];
    if (!$terms) {
        foreach ($docs as $i => $_) if ($ok($i)) $scored[$i] = 0.0;
        uksort($scored, fn($a, $b) => strcmp($docs[$a]['id'], $docs[$b]['id']));
    } else {
        foreach ($terms as $term) {
            $list = $post[$term] ?? [];
            if (!$list) continue;
            $df = count($list);
            $idf = log(($n - $df + 0.5) / ($df + 0.5) + 1.0);
            foreach ($list as [$i, $tf]) {
                if (!$ok($i)) continue;
                $den = $tf + 1.5 * (1 - 0.75 + 0.75 * ($lens[$i] / $avg));
                $scored[$i] = ($scored[$i] ?? 0.0) + $idf * (($tf * 2.5) / $den);
            }
        }
        $scored = array_filter($scored, fn($s) => $s > 0);
        uksort($scored, fn($a, $b) => [$scored[$b], $docs[$a]['id']] <=> [$scored[$a], $docs[$b]['id']]);
    }
    $facets = ['categories' => [], 'languages' => [], 'source_repos' => []];
    $hits = [];
    foreach ($scored as $i => $score) {
        $r = $docs[$i];
        foreach (['categories' => 'category', 'languages' => 'language', 'source_repos' => 'source_repo'] as $fk => $field) $facets[$fk][$r[$field]] = ($facets[$fk][$r[$field]] ?? 0) + 1;
        $hits[] = gdSummary($r, $mode ?? 'strict', $asOf ?: time()) + ['score' => round($score, 6), 'snippet' => gdSnippet($r, $terms)];
    }
    foreach ($facets as &$f) ksort($f);
    unset($f);
    return ['query' => $q, 'terms' => $terms, 'total' => count($hits), 'hits' => $hits, 'facets' => $facets];
}

/** Lo que hay en la bóveda, por categoría, lenguaje, origen, privacidad y modo. */
function gdStats(array $resources): array {
    $s = ['total' => count($resources), 'sealed' => 0, 'bytes' => 0, 'words' => 0, 'categories' => [], 'languages' => [], 'source_repos' => [], 'privacy' => [], 'recall_modes' => []];
    foreach ($resources as $r) {
        if (gdIsSealed((string)$r['body'])) $s['sealed']++;
        $s['bytes'] += strlen((string)$r['body']);
        $s['words'] += gdIntegrity(gdSafeBody((string)$r['body']))['words'];
        foreach (['categories' => 'category', 'languages' => 'language', 'source_repos' => 'source_repo', 'privacy' => 'privacy_level', 'recall_modes' => 'recall_mode'] as $k => $f) $s[$k][$r[$f]] = ($s[$k][$r[$f]] ?? 0) + 1;
    }
    foreach (['categories', 'languages', 'source_repos', 'privacy', 'recall_modes'] as $k) arsort($s[$k]);
    return $s;
}

// ---- skills (services/ts-mcp-bridge/src/skills.ts)
function gdSkillMeta(array $r): array {
    $m = is_array($r['metadata'] ?? null) ? $r['metadata'] : [];
    $m += ['author' => $r['source_repo'], 'version' => '1.0.0', 'category' => $r['category']];
    if (!is_array($m['tags'] ?? null)) $m['tags'] = $r['tags'];
    return $m;
}
function gdSkills(array $resources): array {
    $out = [];
    foreach (gdSorted($resources, true) as $r) {
        if ($r['category'] !== 'agent-skill') continue;
        $out[] = ['id' => $r['id'], 'name' => ($r['name'] ?? '') !== '' ? $r['name'] : $r['id'], 'title' => $r['title'],
            'description' => ($r['description'] ?? '') !== '' ? $r['description'] : $r['title'], 'language' => $r['language'], 'source_repo' => $r['source_repo'],
            'source_url' => $r['source_url'], 'tags' => $r['tags'], 'metadata' => gdSkillMeta($r), 'privacy_level' => $r['privacy_level'],
            'recall_mode' => $r['recall_mode'], 'sealed' => gdIsSealed((string)$r['body']), 'sha256' => $r['sha256'], 'updated_at' => $r['updated_at']];
    }
    return ['protocol' => 'mercury-agent-skills/v1', 'include_private' => true, 'total' => count($out), 'skills' => $out];
}
function gdYaml($v, int $indent): string {
    $pad = str_repeat(' ', $indent);
    if ($v === null) return 'null';
    if (is_bool($v)) return $v ? 'true' : 'false';
    if (is_int($v) || is_float($v)) return (string)$v;
    if (is_string($v)) return (string)json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (is_array($v) && array_is_list($v)) return '[' . implode(', ', array_map(fn($x) => gdYaml(is_array($x) ? json_encode($x) : $x, 0), $v)) . ']';
    if (is_array($v)) {
        if (!$v) return '{}';
        $s = '';
        foreach ($v as $k => $x) $s .= "\n$pad$k:" . (is_array($x) && !array_is_list($x) ? gdYaml($x, $indent + 2) : ' ' . gdYaml($x, $indent + 2));
        return $s;
    }
    return (string)json_encode((string)$v);
}
function gdSkillExport(array $resources, string $id): array {
    if (preg_match(GD_SLUG, $id) !== 1) throw new GdError('invalid_id', "Invalid skill slug '$id'", 400);
    $r = $resources[$id] ?? null;
    if (!is_array($r) || $r['category'] !== 'agent-skill') throw new GdError('not_found', "Agent skill '$id' not found", 404);
    $name = ($r['name'] ?? '') !== '' ? $r['name'] : $r['id'];
    $desc = ($r['description'] ?? '') !== '' ? $r['description'] : $r['title'];
    $meta = gdSkillMeta($r);
    $lines = ['---', 'name: ' . gdYaml($name, 0), 'description: ' . gdYaml($desc, 0), 'metadata:'];
    foreach ($meta as $k => $v) $lines[] = "  $k:" . (is_array($v) && !array_is_list($v) ? gdYaml($v, 4) : ' ' . gdYaml($v, 4));
    $lines[] = '---'; $lines[] = '';
    $body = rtrim((string)preg_replace('/^\n+/', '', gdSafeBody((string)$r['body'])));
    if ($body !== '') { $lines[] = $body; $lines[] = ''; }
    $sealed = gdIsSealed((string)$r['body']);
    return ['ok' => true, 'bundle' => ['id' => $r['id'], 'name' => $name, 'description' => $desc, 'metadata' => $meta, 'tags' => $r['tags'],
        'privacy_level' => $r['privacy_level'], 'sealed' => $sealed, 'skill_markdown' => implode("\n", $lines)]];
}

// ---- contexto para agentes (services/ts-mcp-bridge/src/context.ts; longitudes en caracteres, como String.length)
function gdCtxScore(array $r, array $terms, string $body): float {
    if (!$terms) return round((float)($r['confidence'] ?? 1.0) * 10 + ($r['category'] === 'agent-skill' ? 1.5 : 1.0) + (!empty($r['grounded']) ? 0.5 : 0.0), 4);
    $fields = [strtolower((string)$r['id']) => 6.0, strtolower((string)$r['title']) => 5.0, strtolower(implode(' ', $r['tags'])) => 4.0,
        strtolower((string)($r['description'] ?? '')) => 3.0, strtolower("{$r['category']} {$r['language']} {$r['source_repo']}") => 2.5];
    $lower = strtolower($body); $score = 0.0; $matched = 0;
    foreach ($terms as $term) {
        $ts = 0.0;
        foreach ($fields as $hay => $w) if ($hay !== '' && str_contains($hay, $term)) $ts += $w;
        $hits = min(substr_count($lower, $term), 8);
        if ($hits > 0) $ts += 1.0 + $hits * 0.6;
        if ($ts > 0) { $matched++; $score += $ts; }
    }
    if ($score == 0.0) return 0.0;
    return round($score + ($matched / count($terms)) * 3.0 + (float)($r['confidence'] ?? 1.0) * 0.5, 4);
}
function gdCut(string $text, int $max, string $suffix): string {
    if ($max <= 0) return '';
    if (mb_strlen($text) <= $max) return $text;
    $lim = max(0, $max - mb_strlen($suffix));
    if ($lim <= 0) return mb_substr($text, 0, $max);
    $c = mb_substr($text, 0, $lim);
    $br = max((int)mb_strrpos($c, "\n"), (int)mb_strrpos($c, ' '));
    if ($br >= intdiv($lim, 2)) $c = mb_substr($c, 0, $br);
    return rtrim($c) . $suffix;
}
function gdContext(array $resources, string $q, string $mode, int $maxTokens, int $asOf): array {
    $maxTokens = max(1, min($maxTokens, 32000));
    $maxChars = $maxTokens * 4;
    $terms = array_values(array_filter(preg_split('/[^a-z0-9_-]+/', strtolower(trim($q))) ?: [], fn($t) => $t !== ''));
    $cands = [];
    foreach ($resources as $r) {
        $gate = gdGate($r, $mode, $asOf);
        if (!$gate['allowed']) continue;
        $body = trim(gdSafeBody((string)$r['body']));
        $score = gdCtxScore($r, $terms, $body);
        if ($terms && $score <= 0) continue;
        $cands[] = [$r, $gate, $body, $score];
    }
    usort($cands, fn($a, $b) => [$b[3], $a[0]['id']] <=> [$a[3], $b[0]['id']]);
    $sections = []; $items = []; $used = 0;
    foreach ($cands as [$r, $gate, $body, $score]) {
        $sep = $sections ? 2 : 0;
        $left = $maxChars - $used - $sep;
        if ($left <= 0) break;
        $head = "## {$r['title']} ({$r['id']} | {$r['category']} | {$gate['label']})\n";
        $item = ['id' => $r['id'], 'title' => $r['title'], 'category' => $r['category'], 'language' => $r['language'], 'source_repo' => $r['source_repo'],
            'privacy_level' => $r['privacy_level'], 'sealed' => gdIsSealed((string)$r['body']), 'score' => $score, 'gate_decision' => $gate];
        if (mb_strlen($head . $body) <= $left) {
            $sections[] = $head . $body; $used += $sep + mb_strlen($head . $body);
            $items[] = $item + ['tokens' => (int)ceil(mb_strlen($head . $body) / 4), 'truncated' => false];
            continue;
        }
        $budget = $left - mb_strlen($head);
        if ($budget >= 24) {
            $ex = $budget > 23 ? gdCut($body, $budget, "\n...[truncated]") : mb_substr($body, 0, $budget);
            if ($ex !== '' && mb_strlen($head . $ex) <= $left) {
                $sections[] = $head . $ex; $used += $sep + mb_strlen($head . $ex);
                $items[] = $item + ['tokens' => (int)ceil(mb_strlen($head . $ex) / 4), 'truncated' => true];
            }
        }
        break;
    }
    $md = implode("\n\n", $sections);
    return ['query' => trim($q), 'mode' => $mode, 'as_of' => gmdate('Y-m-d\TH:i:s\Z', $asOf), 'max_tokens' => $maxTokens,
        'used_tokens' => (int)ceil(mb_strlen($md) / 4), 'include_private' => true, 'total_candidates' => count($cands), 'items' => $items, 'packed_markdown' => $md];
}

/** La lista con compuertas: con «mode» solo lo admitido; sin «mode», todo (así la sincronización nunca cree que algo se borró). */
function gdRecall(array $resources, array $filters, string $modeParam, int $asOf): array {
    $mode = $modeParam === '' ? null : gdMode($modeParam);
    $items = []; $rejected = [];
    foreach (gdSorted($resources, true) as $r) {
        if (!gdMatches($r, $filters)) continue;
        $s = gdSummary($r, $mode ?? 'strict', $asOf);
        if ($mode !== null && !$s['gate_decision']['allowed']) { $rejected[] = $s; continue; }
        $items[] = $s;
    }
    return ['items' => $items, 'total' => count($items), 'mode' => $mode ?? 'strict', 'as_of' => gmdate('Y-m-d\TH:i:s\Z', $asOf), 'rejected' => $rejected];
}
