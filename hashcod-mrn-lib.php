<?php
declare(strict_types=1);
/**
 * OpencriptG › MRN (docs/OPENCRIPTG_MRN.md): mini redes neuronales creadas en OpencriptG, guardadas CIFRADAS con el code que se elige
 * en OpencriptG y asignadas a una cuenta. Aquí:
 *
 *  - Almacén de MRN cifradas (espacio «mrn-vault» del almacén compartido, o data_storage/mrn-vault). Solo llega el sobre: AES-256-GCM
 *    con una clave Argon2id del code, que nunca sale de OpencriptG (opencriptg-web/cmd/desktop/mrn.go). La plataforma no puede abrirlo.
 *  - Asignar: OpencriptG descifra con el code y manda la MRN a la plataforma, que comprueba que es exactamente la del sobre (SHA-256 de
 *    su cabecera autenticada) y la activa en la cuenta (minired-runtime, /internal/minired/admin/publish).
 *  - RAG para crear mejores MRN: documentos (descripciones de puestos, CV, catálogos de roles) → fragmentos → para cada rol, los
 *    fragmentos más relevantes (BM25 + e5 si el modelo está en el servidor, fusionados con RRF; o RAGFlow si está configurado) →
 *    skills propuestas EXTRAÍDAS de esos fragmentos, cada una con su cita. Nada se inventa: una skill sin fragmento que la diga no sale.
 *  - RAGFlow (github.com/infiniflow/ragflow, Apache-2.0) por su API HTTPS, si RAGFLOW_URL (https://…) y RAGFLOW_API_KEY existen: los
 *    documentos se suben a un dataset «hashcod-mrn», se analizan con su DeepDoc y la búsqueda usa /api/v1/retrieval.
 */

require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/admin-search-lib.php';

const MRN_VAULT_NS = 'mrn-vault';
const MRN_RAG_NS = 'mrn-rag';
const MRN_VAULT_MAX = 500;
const MRN_ENVELOPE_MAX = 12 * 1024 * 1024;
const MRN_RAG_DOCS_MAX = 200;
const MRN_RAG_TEXT_MAX = 1024 * 1024;
const MRN_CHUNK = 700;

/* ---------- almacenamiento (almacén compartido o archivos) ---------- */

function mrnFile(string $ns, string $key): string { return __DIR__ . '/data_storage/' . $ns . '/' . preg_replace('/[^a-z0-9:_-]/i', '_', $key) . '.json'; }
function mrnGet(string $ns, string $key): ?string {
    if (sharedKvEnabled()) return sharedKvGet($ns, $key);
    $f = mrnFile($ns, $key);
    return is_readable($f) ? (string)file_get_contents($f) : null;
}
function mrnPut(string $ns, string $key, string $value): void {
    if (sharedKvEnabled()) { sharedKvPut($ns, $key, $value); return; }
    $f = mrnFile($ns, $key); @mkdir(dirname($f), 0700, true);
    file_put_contents($f, $value, LOCK_EX);
}
function mrnDel(string $ns, string $key): void {
    if (sharedKvEnabled()) { sharedKvDelete($ns, $key); return; }
    @unlink(mrnFile($ns, $key));
}
function mrnList(string $ns, string $key): array { $v = json_decode((string)mrnGet($ns, $key), true); return is_array($v) ? array_values(array_filter($v, 'is_array')) : []; }
function mrnUpdate(string $ns, string $key, callable $fn): void {
    if (sharedKvEnabled()) {
        sharedKvUpdate($ns, $key, fn(?string $cur) => ['write', json_encode($fn(json_decode((string)$cur, true) ?: []), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)], true);
        return;
    }
    $f = mrnFile($ns, $key); @mkdir(dirname($f), 0700, true);
    $h = fopen($f, 'c+'); flock($h, LOCK_EX);
    $v = $fn(json_decode((string)stream_get_contents($h), true) ?: []);
    ftruncate($h, 0); rewind($h); fwrite($h, json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)); fflush($h); flock($h, LOCK_UN); fclose($h);
}
function mrnId(): string { return bin2hex(random_bytes(8)); }
function mrnIdOk($id): bool { return is_string($id) && preg_match('/^[a-f0-9]{16}$/', $id) === 1; }
function mrnClean(string $s, int $max): string { return mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $s) ?? ''), 0, $max); }

/* ---------- almacén de MRN cifradas ---------- */

/** Comprueba que el sobre tiene la forma del de OpencriptG (sin poder abrirlo) y devuelve su cabecera, o [null, error]. */
function mrnEnvelopeCheck($env): array {
    if (!is_array($env) || ($env['v'] ?? null) !== 1 || ($env['alg'] ?? '') !== 'AES-256-GCM' || ($env['kdf'] ?? '') !== 'argon2id') return [null, 'Sobre de MRN no reconocido.'];
    foreach (['salt' => 16, 'nonce' => 12] as $k => $len) {
        $b = base64_decode((string)($env[$k] ?? ''), true);
        if ($b === false || strlen($b) !== $len) return [null, 'Sobre de MRN dañado.'];
    }
    foreach (['t', 'm', 'p'] as $k) if (!is_int($env[$k] ?? null)) return [null, 'Sobre de MRN dañado.'];
    $ct = base64_decode((string)($env['ct'] ?? ''), true);
    $hb = base64_decode((string)($env['header'] ?? ''), true);
    $head = $hb === false ? null : json_decode($hb, true);
    if ($ct === false || strlen($ct) < 17 || strlen($ct) > MRN_ENVELOPE_MAX || !is_array($head) || ($head['kind'] ?? '') !== 'ocg-mrn'
        || !preg_match('/^[a-f0-9]{64}$/', (string)($head['modelSha256'] ?? '')) || !preg_match('/^[a-f0-9]{16}$/', (string)($head['codeFp'] ?? ''))) return [null, 'Sobre de MRN dañado.'];
    if (count(array_diff(array_keys($env), ['v', 'alg', 'kdf', 't', 'm', 'p', 'salt', 'nonce', 'header', 'ct'])) > 0) return [null, 'El sobre lleva campos de más.'];
    return [$head, ''];
}

function mrnVaultItems(): array { return array_reverse(mrnList(MRN_VAULT_NS, 'items')); }

/** Guarda un sobre cifrado. $summary: lo que el panel muestra (roles, skills, precisión) — nunca la MRN. Devuelve [item|null, error]. */
function mrnVaultStore($env, array $summary): array {
    [$head, $err] = mrnEnvelopeCheck($env);
    if ($head === null) return [null, $err];
    $roles = array_values(array_slice(array_map(fn($r) => mrnClean((string)$r, 80), array_filter((array)($summary['roles'] ?? []), 'is_string')), 0, 64));
    $item = ['id' => mrnId(), 'name' => mrnClean((string)($head['name'] ?? 'MRN'), 80) ?: 'MRN', 'roles' => $roles,
        'skills' => max(0, min(5000, (int)($summary['skills'] ?? 0))), 'precision' => is_numeric($summary['precision'] ?? null) ? round((float)$summary['precision'], 4) : null,
        'arquitectura' => mrnClean((string)($summary['arquitectura'] ?? ''), 40), 'rag' => !empty($summary['rag']),
        'code' => ['label' => mrnClean((string)($head['codeLabel'] ?? ''), 80), 'fp' => (string)$head['codeFp']], 'modelSha256' => (string)$head['modelSha256'],
        'bytes' => strlen((string)$env['ct']), 'created' => gmdate('c'), 'assignments' => []];
    $err = '';
    mrnUpdate(MRN_VAULT_NS, 'items', function (array $list) use ($item, &$err) {
        if (count($list) >= MRN_VAULT_MAX) { $err = 'El almacén de MRN está lleno (' . MRN_VAULT_MAX . ').'; return $list; }
        $list[] = $item;
        return $list;
    });
    if ($err !== '') return [null, $err];
    mrnPut(MRN_VAULT_NS, 'env:' . $item['id'], json_encode($env, JSON_UNESCAPED_SLASHES));
    return [$item, ''];
}
function mrnVaultItem(string $id): ?array { foreach (mrnList(MRN_VAULT_NS, 'items') as $it) if (($it['id'] ?? '') === $id) return $it; return null; }
function mrnVaultEnvelope(string $id): ?array { $v = json_decode((string)mrnGet(MRN_VAULT_NS, 'env:' . $id), true); return is_array($v) ? $v : null; }
function mrnVaultDelete(string $id): bool {
    $found = false;
    mrnUpdate(MRN_VAULT_NS, 'items', function (array $list) use ($id, &$found) {
        return array_values(array_filter($list, function ($it) use ($id, &$found) { if (($it['id'] ?? '') === $id) { $found = true; return false; } return true; }));
    });
    if ($found) mrnDel(MRN_VAULT_NS, 'env:' . $id);
    return $found;
}
function mrnVaultAssigned(string $id, string $owner, string $email, ?string $version): void {
    mrnUpdate(MRN_VAULT_NS, 'items', function (array $list) use ($id, $owner, $email, $version) {
        foreach ($list as $i => $it) if (($it['id'] ?? '') === $id) {
            $list[$i]['assignments'] = array_slice(array_merge((array)($it['assignments'] ?? []), [['owner' => $owner, 'email' => $email, 'version' => $version, 'at' => gmdate('c')]]), -50);
        }
        return $list;
    });
}

/** La MRN descifrada en OpencriptG ¿es exactamente la del sobre? (SHA-256 del ONNX, que va en la cabecera autenticada). */
function mrnMatchesVault(array $item, string $modelB64): bool {
    $model = base64_decode($modelB64, true);
    return $model !== false && $model !== '' && hash_equals((string)$item['modelSha256'], hash('sha256', $model));
}

/* ---------- RAGFlow (opcional, solo HTTPS) ---------- */

function mrnRagflowUrl(): string {
    $u = rtrim(trim((string)getenv('RAGFLOW_URL')), '/');
    return preg_match('#^https://[a-z0-9.-]+(:\d{1,5})?(/[A-Za-z0-9._~/-]*)?$#i', $u) ? $u : '';   // nada por HTTP
}
function mrnRagflowKey(): string { return trim((string)getenv('RAGFLOW_API_KEY')); }
function mrnRagflowEnabled(): bool { return mrnRagflowUrl() !== '' && mrnRagflowKey() !== ''; }

/** Una llamada a la API de RAGFlow. $multipart: [campo => CURLFile]. Devuelve ['ok' => bool, 'data' => mixed, 'error' => string]. */
function mrnRagflow(string $method, string $path, ?array $json = null, ?array $multipart = null, int $timeout = 60): array {
    if (!mrnRagflowEnabled()) return ['ok' => false, 'data' => null, 'error' => 'RAGFlow no está configurado.'];
    $ch = curl_init(mrnRagflowUrl() . $path);
    $headers = ['Authorization: Bearer ' . mrnRagflowKey(), 'Accept: application/json'];
    $opts = [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2];
    if ($json !== null) { $headers[] = 'Content-Type: application/json'; $opts[CURLOPT_POSTFIELDS] = json_encode($json, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); }
    if ($multipart !== null) $opts[CURLOPT_POSTFIELDS] = $multipart;
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch); $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); $err = curl_error($ch); curl_close($ch);
    if ($body === false) return ['ok' => false, 'data' => null, 'error' => 'RAGFlow no responde: ' . $err];
    $j = json_decode((string)$body, true);
    if ($status !== 200 || !is_array($j) || ($j['code'] ?? -1) !== 0) return ['ok' => false, 'data' => null, 'error' => 'RAGFlow: ' . mb_substr((string)($j['message'] ?? ('HTTP ' . $status)), 0, 200)];
    return ['ok' => true, 'data' => $j['data'] ?? null, 'error' => ''];
}
/** El dataset «hashcod-mrn» (se crea la primera vez). */
function mrnRagflowDataset(): string {
    $cached = (string)mrnGet(MRN_RAG_NS, 'ragflow-dataset');
    if (preg_match('/^[A-Za-z0-9_-]{8,64}$/', $cached)) return $cached;
    $r = mrnRagflow('GET', '/api/v1/datasets?name=hashcod-mrn&page=1&page_size=5');
    $id = '';
    if ($r['ok'] && is_array($r['data'])) foreach ($r['data'] as $d) if (($d['name'] ?? '') === 'hashcod-mrn') $id = (string)$d['id'];
    if ($id === '') { $c = mrnRagflow('POST', '/api/v1/datasets', ['name' => 'hashcod-mrn']); if ($c['ok']) $id = (string)($c['data']['id'] ?? ''); }
    if (!preg_match('/^[A-Za-z0-9_-]{8,64}$/', $id)) throw new RuntimeException('No se pudo crear el dataset de RAGFlow.');
    mrnPut(MRN_RAG_NS, 'ragflow-dataset', $id);
    return $id;
}
function mrnRagflowUpload(string $name, string $text): string {
    $ds = mrnRagflowDataset();
    $tmp = tempnam(sys_get_temp_dir(), 'mrnrag');
    file_put_contents($tmp, $text);
    try {
        $r = mrnRagflow('POST', '/api/v1/datasets/' . $ds . '/documents', null, ['file' => new CURLFile($tmp, 'text/markdown', preg_replace('/[^\w.\- ]+/u', '_', $name) . '.md')], 120);
    } finally { @unlink($tmp); }
    $doc = $r['ok'] ? (string)($r['data'][0]['id'] ?? '') : '';
    if ($doc === '') throw new RuntimeException($r['error'] ?: 'RAGFlow no devolvió el documento.');
    $p = mrnRagflow('POST', '/api/v1/datasets/' . $ds . '/chunks', ['document_ids' => [$doc]]);
    if (!$p['ok']) throw new RuntimeException($p['error']);
    return $doc;
}
/** Fragmentos de RAGFlow para una pregunta: [['text', 'doc', 'score']]. */
function mrnRagflowRetrieve(string $question, int $k): array {
    $r = mrnRagflow('POST', '/api/v1/retrieval', ['question' => $question, 'dataset_ids' => [mrnRagflowDataset()], 'page' => 1, 'page_size' => $k,
        'similarity_threshold' => 0.2, 'keyword' => true]);
    if (!$r['ok']) throw new RuntimeException($r['error']);
    $out = [];
    foreach ((array)($r['data']['chunks'] ?? []) as $c) {
        if (!is_string($c['content'] ?? null)) continue;
        $out[] = ['text' => $c['content'], 'doc' => (string)($c['document_keyword'] ?? ''), 'score' => (float)($c['similarity'] ?? 0)];
    }
    return $out;
}

/* ---------- documentos del RAG ---------- */

/** Fragmentos de ~700 caracteres por párrafos (un párrafo largo se parte por frases); cada apartado (# título) empieza uno nuevo. */
function mrnChunks(string $text): array {
    $text = str_replace("\r\n", "\n", $text);
    $chunks = []; $cur = ''; $heading = '';
    foreach (preg_split('/\n{2,}/', $text) ?: [] as $para) {
        $para = trim($para);
        if ($para === '') continue;
        if (preg_match('/^#{1,6}\s+(.+)$/', $para, $m)) {   // un apartado nuevo empieza un fragmento nuevo: no se mezclan roles
            if (trim($cur) !== '') $chunks[] = $cur;
            $cur = ''; $heading = trim(strtok($m[1], "\n"));
        }
        $pieces = mb_strlen($para) > MRN_CHUNK ? (preg_split('/(?<=[.!?;])\s+|\n/u', $para) ?: [$para]) : [$para];
        foreach ($pieces as $p) {
            if (mb_strlen($cur) + mb_strlen($p) > MRN_CHUNK && $cur !== '') { $chunks[] = $cur; $cur = $heading !== '' && !str_contains($p, $heading) ? $heading . "\n" : ''; }
            $cur .= ($cur === '' || str_ends_with($cur, "\n") ? '' : "\n") . $p;
        }
    }
    if (trim($cur) !== '') $chunks[] = $cur;
    return array_slice($chunks, 0, 2000);
}

function mrnRagDocs(): array { return array_reverse(mrnList(MRN_RAG_NS, 'docs')); }

/** Añade un documento (ya en Markdown/texto). Devuelve [doc|null, error]. */
function mrnRagAdd(string $name, string $text): array {
    $name = mrnClean($name, 120) ?: 'documento';
    if (trim($text) === '' || strlen($text) > MRN_RAG_TEXT_MAX || !mb_check_encoding($text, 'UTF-8')) return [null, 'El documento está vacío o supera 1 MB de texto.'];
    if (count(mrnList(MRN_RAG_NS, 'docs')) >= MRN_RAG_DOCS_MAX) return [null, 'Hay demasiados documentos (' . MRN_RAG_DOCS_MAX . ').'];
    $chunks = mrnChunks($text);
    if (!$chunks) return [null, 'El documento no tiene texto que analizar.'];
    $vectors = [];   // e5 (si el modelo está en el servidor); sin él, la búsqueda usa solo BM25
    foreach (array_chunk($chunks, 48) as $batch) {
        $out = adminSearchEngine(['op' => 'embed', 'kind' => 'passage', 'texts' => $batch], 60.0);
        if (!is_array($out) || count($out['vectors'] ?? []) !== count($batch)) { $vectors = []; break; }
        foreach ($out['vectors'] as $v) $vectors[] = adminSearchPack($v);
    }
    $doc = ['id' => mrnId(), 'name' => $name, 'chars' => mb_strlen($text), 'chunks' => count($chunks), 'sha256' => hash('sha256', $text), 'created' => gmdate('c'), 'dense' => (bool)$vectors];
    foreach (mrnList(MRN_RAG_NS, 'docs') as $d) if (($d['sha256'] ?? '') === $doc['sha256']) return [null, 'Ese documento ya está («' . $d['name'] . '»).'];
    if (mrnRagflowEnabled()) {
        try { $doc['ragflow'] = mrnRagflowUpload($name, $text); }
        catch (Throwable $e) { $doc['ragflowError'] = mb_substr($e->getMessage(), 0, 200); }
    }
    mrnPut(MRN_RAG_NS, 'doc:' . $doc['id'], json_encode(['chunks' => $chunks, 'vectors' => $vectors], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    mrnUpdate(MRN_RAG_NS, 'docs', fn(array $l) => array_merge($l, [$doc]));
    return [$doc, ''];
}
function mrnRagDelete(string $id): bool {
    $found = null;
    mrnUpdate(MRN_RAG_NS, 'docs', function (array $l) use ($id, &$found) {
        return array_values(array_filter($l, function ($d) use ($id, &$found) { if (($d['id'] ?? '') === $id) { $found = $d; return false; } return true; }));
    });
    if ($found === null) return false;
    mrnDel(MRN_RAG_NS, 'doc:' . $id);
    if (!empty($found['ragflow']) && mrnRagflowEnabled()) { try { mrnRagflow('DELETE', '/api/v1/datasets/' . mrnRagflowDataset() . '/documents', ['ids' => [$found['ragflow']]]); } catch (Throwable) {} }
    return true;
}

/** Los fragmentos más relevantes para una pregunta: [['text', 'doc', 'score', 'engine']]. RAGFlow si está; si no, BM25 + e5 (RRF). */
function mrnRagRetrieve(string $question, int $k = 6): array {
    $docs = mrnList(MRN_RAG_NS, 'docs');
    if (mrnRagflowEnabled() && array_filter($docs, fn($d) => !empty($d['ragflow']))) {
        try {
            $rf = mrnRagflowRetrieve($question, $k);
            $top = max(1e-9, ...array_column($rf, 'score') ?: [1e-9]);
            return array_map(fn($c) => $c + ['rel' => round($c['score'] / $top, 4), 'engine' => 'RAGFlow'], $rf);
        }
        catch (Throwable $e) { error_log('[mrn] RAGFlow: ' . $e->getMessage()); }   // si RAGFlow falla, sigue el RAG local
    }
    $all = []; $vecs = [];
    foreach ($docs as $d) {
        $c = json_decode((string)mrnGet(MRN_RAG_NS, 'doc:' . $d['id']), true);
        foreach ((array)($c['chunks'] ?? []) as $i => $t) { $all[] = ['text' => (string)$t, 'doc' => (string)$d['name']]; $vecs[] = (string)($c['vectors'][$i] ?? ''); }
    }
    if (!$all) return [];
    // relevancia 0–1 de cada fragmento: BM25 respecto al mejor y, con e5, la similitud por encima de 0,78 respecto a la mejor
    $lists = []; $rel = [];
    $bm = adminSearchBm25(array_map(fn($c) => adminSearchTokens($c['text']), $all), adminSearchTokens($question));
    $lists[] = array_slice(array_keys($bm), 0, 40);
    $topBm = $bm ? max($bm) : 0.0;
    foreach ($bm as $i => $sc) $rel[$i] = $topBm > 0 ? $sc / $topBm : 0.0;
    $q = array_filter($vecs) ? adminSearchEngine(['op' => 'embed', 'kind' => 'query', 'texts' => [$question]], 20.0) : null;
    if (is_array($q) && isset($q['vectors'][0])) {
        $dense = [];
        foreach ($vecs as $i => $p) if ($p !== '') $dense[$i] = adminSearchDot($q['vectors'][0], adminSearchUnpack($p));
        $dense = array_filter($dense, fn($s) => $s > 0.78);
        arsort($dense);
        $lists[] = array_slice(array_keys($dense), 0, 40);
        $topD = $dense ? max($dense) : 0.0;
        foreach ($dense as $i => $sc) $rel[$i] = max($rel[$i] ?? 0.0, $topD > 0.78 ? ($sc - 0.78) / ($topD - 0.78) : 0.0);
    }
    $fused = adminSearchRrf($lists);
    $out = [];
    foreach (array_slice($fused, 0, $k, true) as $i => $score) $out[] = $all[$i] + ['score' => round($score, 5), 'rel' => round($rel[$i] ?? 0.0, 4), 'engine' => count($lists) > 1 ? 'BM25 + e5' : 'BM25'];
    return $out;
}

/* ---------- skills propuestas para un rol (extractivo, con cita) ---------- */

const MRN_CUES = '(?:habilidades|skills|competencias|conocimientos|requisitos|requerimientos|experiencia\s+en|dominio\s+de|manejo\s+de|herramientas|tecnolog[ií]as|stack|requirements|responsabilidades|funciones|perfil|se\s+requiere|imprescindible|deseable)';
// calificativos y palabras que, solos, no son una skill; y verbos auxiliares que no empiezan una («estar pendiente»)
const MRN_VAGUE = ['medio', 'media', 'bajo', 'baja', 'alto', 'alta', 'elevado', 'elevada', 'frecuencia', 'nivel', 'grado', 'poco', 'mucho', 'nada', 'siempre',
    'nunca', 'casi', 'si', 'no', 'otro', 'otros', 'otra', 'otras', 'varios', 'general', 'bueno', 'buena', 'malo', 'mala', 'regular', 'adecuado', 'adecuada',
    'suficiente', 'insuficiente', 'parcial', 'total', 'escaso', 'escasa', 'excelente', 'aceptable', 'deficiente', 'ninguno', 'ninguna', 'puntos', 'criterio', 'criterios'];
const MRN_AUX = ['estar', 'ser', 'tener', 'haber', 'hacer', 'ir', 'poder', 'deber', 'esta', 'es', 'son', 'hay', 'tiene', 'puede', 'debe'];
const MRN_STOP = ['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'para', 'por', 'un', 'una', 'y', 'o', 'e', 'a', 'al', 'su', 'sus', 'que', 'se', 'es', 'muy', 'buen', 'buena',
    'the', 'and', 'or', 'of', 'to', 'in', 'with', 'for', 'a', 'an', 'experiencia', 'conocimientos', 'conocimiento', 'manejo', 'años', 'año', 'nivel', 'otros', 'etc',
    'segun', 'sobre', 'entre', 'hasta', 'desde', 'como', 'cuando', 'donde', 'sin', 'tras', 'ante', 'mas', 'menos', 'muy', 'lo', 'le', 'les', 'mi', 'tu', 'este', 'esta', 'ese', 'esa'];

/** Frases candidatas de un fragmento: elementos de listas y lo que sigue a «Requisitos:», «Skills:», «Experiencia en…». */
function mrnPhrases(string $text): array {
    $out = [];
    foreach (preg_split('/\n/', $text) ?: [] as $line) {
        $line = trim($line);
        if (preg_match('/^(?:[-*•·▪◦]|\d{1,2}[.)])\s+(.+)$/u', $line, $m)) $out[] = $m[1];
        if (preg_match_all('/' . MRN_CUES . '\s*[:：]?\s+([^.\n]{3,240})/iu', $line, $mm)) foreach ($mm[1] as $x) $out[] = $x;
    }
    $phrases = [];
    foreach ($out as $x) {
        $x = preg_replace('/\([^)]*\)|\[[^\]]*\]|\*\*|__|`/u', ' ', $x) ?? $x;
        foreach (preg_split('/\s*(?:[,;\/|]|\s+y\s+|\s+e\s+|\s+and\s+|\s+o\s+|\s+or\s+)\s*/iu', $x) ?: [] as $p) {
            $p = trim(preg_replace('/^(?:' . MRN_CUES . ')\s*[:：]?\s*/iu', '', $p) ?? $p, " \t.:-–—·*\"'«»");
            $p = preg_replace('/^(?:experiencia|conocimientos?|manejo|dominio|uso)\s+(?:en|de|con)\s+/iu', '', $p) ?? $p;
            $p = trim(preg_replace('/^(?:\d+(?:\.\d+)*\.?|[a-z]\)|[ivx]+\.)\s+/iu', '', $p) ?? $p);   // sin la numeración: «1.1.», «2.3», «a)», «iv.»
            $words = preg_split('/\s+/u', $p, -1, PREG_SPLIT_NO_EMPTY) ?: [];
            if (count($words) < 1 || count($words) > 4 || mb_strlen($p) < 2 || mb_strlen($p) > 40 || preg_match('/^[\d.,%]+$/', $p)) continue;
            $folded = array_map(fn($w) => adminSearchFold($w), $words);
            if (!array_diff($folded, MRN_STOP)) continue;
            // una skill no empieza ni termina en palabra vacía («bajo según el»), no es solo un calificativo («medio», «frecuencia elevada»)
            // ni empieza por un verbo auxiliar («estar pendiente»)
            if (in_array($folded[0], MRN_STOP, true) || in_array(end($folded), MRN_STOP, true) || in_array($folded[0], MRN_AUX, true)) continue;
            if (!array_diff($folded, MRN_VAGUE, MRN_STOP)) continue;
            $phrases[] = $p;
        }
    }
    return $phrases;
}

/** Skills propuestas para cada rol, desde los documentos. @return array<int, array{rol:string, skills:array, fragmentos:int, motor:string}> */
function mrnRagPropose(array $roles, int $want = 12): array {
    $out = [];
    foreach (array_slice($roles, 0, 64) as $role) {
        $role = mrnClean((string)$role, 80);
        if ($role === '') continue;
        $passages = mrnRagRetrieve($role, 8);   // solo el rol: palabras genéricas («requisitos») emparejarían apartados de otros roles
        $cands = [];
        $used = 0;
        foreach ($passages as $rank => $p) {
            $mentions = str_contains(adminSearchFold($p['text']), adminSearchFold($role));
            if ($rank > 0 && !$mentions && ($p['rel'] ?? 0) < 0.45) continue;   // solo fragmentos que de verdad hablan de este rol
            $used++;
            $weight = ($p['rel'] ?? 0.5) + ($mentions ? 0.5 : 0.0);
            foreach (array_unique(array_map(fn($x) => mb_strtolower($x), mrnPhrases($p['text']))) as $skill) {
                $key = adminSearchFold($skill);
                if ($key === adminSearchFold($role)) continue;
                $cands[$key] ??= ['skill' => $skill, 'score' => 0.0, 'docs' => [], 'cita' => ''];
                $cands[$key]['score'] += $weight;
                if (!in_array($p['doc'], $cands[$key]['docs'], true)) $cands[$key]['docs'][] = $p['doc'];
                if ($cands[$key]['cita'] === '') {
                    $pos = mb_stripos($p['text'], $skill);
                    $cands[$key]['cita'] = $pos === false ? mb_substr($p['text'], 0, 120) : trim(mb_substr($p['text'], max(0, $pos - 50), mb_strlen($skill) + 100));
                }
            }
        }
        uasort($cands, fn($a, $b) => $b['score'] <=> $a['score'] ?: count($b['docs']) <=> count($a['docs']));
        $skills = array_map(fn($c) => ['skill' => $c['skill'], 'score' => round($c['score'], 3), 'docs' => $c['docs'], 'cita' => $c['cita']], array_slice(array_values($cands), 0, $want));
        $out[] = ['rol' => $role, 'skills' => $skills, 'fragmentos' => $used, 'motor' => $passages[0]['engine'] ?? '—'];
    }
    return $out;
}
