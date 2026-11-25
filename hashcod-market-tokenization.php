<?php
declare(strict_types=1);
/**
 * Índices de tokenización (docs/HASHCOD_MARKET.md › Índices de tokenización).
 *
 * Cada solicitud de tokenización crea automáticamente su índice en el Mercado (símbolo TK + 6 caracteres de la solicitud).
 * Su valor sigue el avance real de la tokenización, con una fórmula fija y pública (tokIndexLevel): no hay precios
 * inventados ni ruido aleatorio; cada vela sale de los cambios de estado registrados y del tiempo transcurrido en cada uno.
 *
 *   enviada 100 · en proceso 130 (+1,5/día hasta 155) · esperando pago 165 (+1/día hasta 190) · completada 200
 *   constancia PSOT vinculada +10 · retrasada: −15 desde el nivel en que estaba y −1/día (mínimo 85)
 *
 * Privacidad: una solicitud de tokenización es privada. El índice lo ven su titular y el administrador; solo aparece a
 * todas las cuentas si el administrador lo publica (active). El registro de eventos vive en el almacén compartido.
 */

const TOK_INDEX_NS = 'market-tokenization';
const TOK_INDEX_BASE = 100.0;
const TOK_INDEX_STAGES = ['pending' => 100.0, 'in_progress' => 130.0, 'awaiting_payment' => 165.0, 'completed' => 200.0];
const TOK_INDEX_DRIFT = ['in_progress' => [1.5, 155.0], 'awaiting_payment' => [1.0, 190.0]];   // puntos por día, techo
const TOK_INDEX_DELAY = [15.0, 1.0, 85.0];                                                       // caída inicial, por día, suelo
const TOK_INDEX_CONSTANCIA = 10.0;
const TOK_INDEX_STATUSES = ['pending', 'in_progress', 'delayed', 'awaiting_payment', 'completed'];
const TOK_INDEX_LABELS = ['pending' => 'Enviada', 'in_progress' => 'En proceso', 'delayed' => 'Retrasada', 'awaiting_payment' => 'Esperando pago', 'completed' => 'Completada'];

function tokIndexSymbol(string $request): string {
    return 'TK' . strtoupper(substr(preg_replace('/[^a-f0-9]/i', '', $request), 0, 6));
}

function tokIndexTime(mixed $value): ?int {
    if (is_int($value)) return $value;
    if (!is_string($value) || $value === '') return null;
    $t = strtotime($value);
    return $t === false ? null : $t;
}

function tokIndexLoad(string $request): ?array {
    if (!sharedKvEnabled() || !preg_match('/^[a-f0-9-]{36}$/D', $request)) return null;
    $raw = sharedKvGet(TOK_INDEX_NS, $request);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    return is_array($data) ? $data : null;
}

/**
 * Registra (o crea) el índice de una solicitud: $patch puede traer status+at, name, constancia, uid. Crea el instrumento
 * en el catálogo la primera vez. Idempotente: el mismo estado no se registra dos veces seguidas.
 */
function tokIndexRecord(string $request, array $patch): ?array {
    if (!sharedKvEnabled() || !preg_match('/^[a-f0-9-]{36}$/D', $request)) return null;
    $saved = null;
    sharedKvUpdate(TOK_INDEX_NS, $request, static function (?string $current) use ($request, $patch, &$saved): array {
        $data = is_string($current) ? (json_decode($current, true) ?: []) : [];
        $data += ['request' => $request, 'symbol' => tokIndexSymbol($request), 'events' => [], 'name' => '', 'uid' => ''];
        $at = tokIndexTime($patch['at'] ?? null) ?? time();
        $status = $patch['status'] ?? null;
        if (is_string($status) && in_array($status, TOK_INDEX_STATUSES, true)) {
            $last = null;
            foreach (array_reverse($data['events']) as $e) if ($e['kind'] === 'status') { $last = $e['status']; break; }
            if ($last !== $status) $data['events'][] = ['kind' => 'status', 'status' => $status, 't' => $at];
        }
        if (is_string($patch['constancia'] ?? null) && preg_match('/^HC-\d{4}-\d{6}$/D', $patch['constancia'])) {
            $known = array_filter($data['events'], static fn($e) => $e['kind'] === 'constancia');
            if (!$known) $data['events'][] = ['kind' => 'constancia', 'number' => $patch['constancia'], 't' => $at];
        }
        if (is_string($patch['name'] ?? null) && trim($patch['name']) !== '') $data['name'] = mb_substr(trim($patch['name']), 0, 60);
        if (is_string($patch['uid'] ?? null) && $patch['uid'] !== '' && $data['uid'] === '') $data['uid'] = $patch['uid'];
        usort($data['events'], static fn($a, $b) => $a['t'] <=> $b['t']);
        $data['events'] = array_slice($data['events'], -500);
        $saved = $data;
        return ['write', json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
    }, true);
    if ($saved) tokIndexEnsureInstrument($saved);
    return $saved;
}

/** Crea o actualiza el instrumento del catálogo (sin tocar «publicado», el logo ni un nombre puesto por el administrador). */
function tokIndexEnsureInstrument(array $data): void {
    $symbol = $data['symbol'];
    sharedKvUpdate(HASHCOD_MARKET_CATALOG_NS, 'instruments', static function (?string $current) use ($data, $symbol): array {
        $catalog = hashcodMarketDecode($current);
        $old = $catalog[$symbol] ?? null;
        if ($old !== null && ($old['recipeMode'] ?? '') !== 'tokenization') return ['keep'];   // el símbolo ya es de otro instrumento
        if ($old === null && count($catalog) >= HASHCOD_MARKET_MAX_INSTRUMENTS) return ['keep'];
        $name = $old['nameLocked'] ?? false ? $old['name'] : ($data['name'] !== '' ? 'Tokenización · ' . $data['name'] : 'Tokenización ' . $symbol);
        $catalog[$symbol] = [
            'symbol' => $symbol, 'name' => mb_substr($name, 0, 80), 'provider' => 'Hashcod · progreso de tokenización', 'kind' => 'index',
            'source' => 'tokenization', 'active' => $old['active'] ?? false, 'recipeMode' => 'tokenization', 'runnerMode' => 'live',
            'synthetic' => false, 'request' => $data['request'], 'owner' => $data['uid'] ?: ($old['owner'] ?? ''),
            'tokenization' => tokIndexSummary($data), 'updatedAt' => time(),
        ] + array_intersect_key($old ?? [], ['logo' => 1, 'nameLocked' => 1]);
        return ['write', json_encode($catalog, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
    }, true);
}

/** Estado actual, nivel actual y si tiene constancia: lo que muestra el Mercado junto al índice. */
function tokIndexSummary(array $data, ?int $now = null): array {
    $now ??= time();
    $status = 'pending'; $stage = 'pending';
    foreach ($data['events'] as $e) if ($e['kind'] === 'status') { $status = $e['status']; if ($status !== 'delayed') $stage = $status; }
    $constancia = (bool)array_filter($data['events'], static fn($e) => $e['kind'] === 'constancia');
    return ['status' => $status, 'stage' => $stage, 'label' => TOK_INDEX_LABELS[$status], 'constancia' => $constancia, 'level' => round(tokIndexLevel($data['events'], $now), 2),
        'since' => $data['events'][0]['t'] ?? $now];
}

/** Nivel del índice en el instante $t según los eventos (ordenados). Fórmula fija y documentada arriba. */
function tokIndexLevel(array $events, int $t): float {
    $level = TOK_INDEX_BASE; $status = null; $since = null; $bonus = 0.0; $before = TOK_INDEX_BASE;
    foreach ($events as $e) {
        if ($e['t'] > $t) break;
        if ($e['kind'] === 'constancia') { $bonus = TOK_INDEX_CONSTANCIA; continue; }
        if ($status !== null && $status !== 'delayed') $before = tokIndexStageLevel($status, $since, $e['t']);
        $status = $e['status']; $since = $e['t'];
    }
    if ($status === null) return $level;
    $level = $status === 'delayed'
        ? max(TOK_INDEX_DELAY[2], $before - TOK_INDEX_DELAY[0] - TOK_INDEX_DELAY[1] * ($t - $since) / 86400)
        : tokIndexStageLevel($status, $since, $t);
    return $level + $bonus;
}

function tokIndexStageLevel(string $status, int $since, int $t): float {
    $base = TOK_INDEX_STAGES[$status] ?? TOK_INDEX_BASE;
    if (!isset(TOK_INDEX_DRIFT[$status])) return $base;
    [$perDay, $cap] = TOK_INDEX_DRIFT[$status];
    return min($cap, $base + $perDay * max(0, $t - $since) / 86400);
}

/** Velas del índice para el Mercado (mismo formato que hashcodMarketHistory). Volumen = eventos de la tokenización. */
function tokIndexHistory(array $instrument, string $interval, ?int $now = null): array {
    $now ??= time();
    $seconds = HASHCOD_MARKET_INTERVALS[$interval];
    $data = tokIndexLoad((string)($instrument['request'] ?? '')) ?? ['events' => []];
    $events = $data['events'];
    $candles = [];
    if ($events && $seconds >= 3600) {
        $start = intdiv($events[0]['t'], $seconds) * $seconds;
        $first = max($start, intdiv($now, $seconds) * $seconds - ($seconds * (HASHCOD_MARKET_MAX_BARS - 1)));
        for ($open = $first; $open <= $now; $open += $seconds) {
            $close = min($now, $open + $seconds);
            $points = [tokIndexLevel($events, max($open, $events[0]['t'])), tokIndexLevel($events, $close)];
            $volume = 0;
            foreach ($events as $e) if ($e['t'] >= $open && $e['t'] < $open + $seconds) {
                $volume++;
                $points[] = tokIndexLevel($events, $e['t'] - 1);
                $points[] = tokIndexLevel($events, $e['t']);
            }
            $candles[] = ['time' => $open, 'open' => round($points[0], 4), 'high' => round(max($points), 4), 'low' => round(min($points), 4),
                'close' => round($points[1], 4), 'volume' => $volume];
        }
    }
    $instrument['tokenization'] = $events ? tokIndexSummary($data, $now) : ($instrument['tokenization'] ?? null);
    $last = $candles ? end($candles) : null;
    return ['instrument' => hashcodMarketInstrumentView($instrument), 'candles' => $candles, 'interval' => $interval,
        'asOf' => $last ? $now : null, 'availableIntervals' => ['1h', '4h', '1d', '1w'], 'runner' => null];
}

/** Sincroniza los índices con la lista de solicitudes del administrador (crea los que falten, también los anteriores). */
function tokIndexSync(array $requests): void {
    foreach ($requests as $r) {
        if (!is_array($r) || !is_string($r['id'] ?? null)) continue;
        $known = tokIndexLoad($r['id']);
        $uid = '';
        if (!$known || $known['uid'] === '') {
            $owner = sharedKvGet(HM_OWNER_NS, $r['id']);
            $uid = is_string($owner) ? (string)(json_decode($owner, true)['uid'] ?? '') : '';
        }
        if (!$known) $known = tokIndexRecord($r['id'], ['status' => 'pending', 'at' => $r['createdAt'] ?? null, 'uid' => $uid, 'name' => $r['name'] ?? '']);
        if ($known) {   // solo se escribe si algo cambió (estado, nombre, constancia o titular)
            $summary = tokIndexSummary($known);
            $same = ($r['status'] ?? $summary['status']) === $summary['status'] && ($r['name'] ?? '') === $known['name']
                && (empty($r['constanciaNumber']) || $summary['constancia']) && ($uid === '' || $known['uid'] !== '');
            if ($same) continue;
        }
        $patch = ['name' => $r['name'] ?? '', 'uid' => $uid];
        if (is_string($r['status'] ?? null)) $patch += ['status' => $r['status'], 'at' => $r['updatedAt'] ?? null];
        if (is_string($r['constanciaNumber'] ?? null) && $r['constanciaNumber'] !== '') $patch['constancia'] = $r['constanciaNumber'];
        tokIndexRecord($r['id'], $patch);
    }
}

/** Edición del administrador: nombre, logotipo y publicación. El resto lo determina la tokenización. */
function tokIndexAdminEdit(string $symbol, array $input): array {
    $name = is_string($input['name'] ?? null) ? trim($input['name']) : '';
    if (preg_match('/^[^\p{C}]{1,80}$/uD', $name) !== 1) throw new HashcodMarketInputError('Introduce un nombre de hasta 80 caracteres.', 422);
    if (!is_bool($input['active'] ?? null)) throw new HashcodMarketInputError('Indica si se publica.', 422);
    $logo = array_key_exists('logo', $input) ? hashcodMarketNormalizeLogo($input['logo']) : false;
    $saved = null;
    sharedKvUpdate(HASHCOD_MARKET_CATALOG_NS, 'instruments', static function (?string $current) use ($symbol, $name, $input, $logo, &$saved): array {
        $catalog = hashcodMarketDecode($current);
        if (($catalog[$symbol]['recipeMode'] ?? '') !== 'tokenization') throw new HashcodMarketInputError('No se encontró el índice.', 404);
        $record = $catalog[$symbol];
        if ($record['name'] !== $name) { $record['name'] = $name; $record['nameLocked'] = true; }
        $record['active'] = $input['active'];
        if ($logo !== false) $record['logo'] = $logo;
        $record['updatedAt'] = time();
        $catalog[$symbol] = $record;
        $saved = hashcodMarketInstrumentView($record);
        return ['write', json_encode($catalog, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
    });
    if ($saved === null) throw new RuntimeException('market_catalog_write_failed');
    return $saved;
}
