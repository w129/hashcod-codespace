<?php
declare(strict_types=1);

const HASHCOD_MARKET_INTERVALS = ['1h' => 3600, '4h' => 14400, '1d' => 86400, '1w' => 604800];
const HASHCOD_MARKET_MAX_BARS = 2000;
const HASHCOD_MARKET_MAX_INSTRUMENTS = 250;
const HASHCOD_MARKET_CATALOG_NS = 'market-catalog';
const HASHCOD_MARKET_SERIES_NS = 'market-candles';
const HASHCOD_MARKET_DEMO_CUTOFF = 1767571200; // 2026-01-05 00:00 UTC (fixed, so examples never masquerade as live quotes).
const HASHCOD_MARKET_DEMOS = [
    'EURUSD' => ['Euro / dólar estadounidense', 'forex', 1.08],
    'GBPUSD' => ['Libra esterlina / dólar estadounidense', 'forex', 1.27],
    'USDJPY' => ['Dólar estadounidense / yen japonés', 'forex', 150.00],
    'SPX' => ['S&P 500', 'index', 5950.00],
    'NDX' => ['Nasdaq 100', 'index', 21200.00],
    'DJI' => ['Dow Jones Industrial Average', 'index', 42500.00],
    'AAPL' => ['Apple', 'stock', 235.00],
    'MSFT' => ['Microsoft', 'stock', 430.00],
    'NVDA' => ['NVIDIA', 'stock', 137.00],
    'BTCUSD' => ['Bitcoin / dólar estadounidense', 'crypto', 95000.00],
    'ETHUSD' => ['Ethereum / dólar estadounidense', 'crypto', 3300.00],
    'XAUUSD' => ['Oro / dólar estadounidense', 'commodity', 2650.00],
    'USOIL' => ['Petróleo WTI', 'commodity', 73.00],
];

final class HashcodMarketInputError extends RuntimeException {}

function hashcodMarketSymbol(mixed $value): string {
    $symbol = is_string($value) ? strtoupper(trim($value)) : '';
    if (preg_match('/^[A-Z0-9][A-Z0-9._:-]{0,23}$/D', $symbol) !== 1) {
        throw new HashcodMarketInputError('Introduce un símbolo válido de hasta 24 caracteres.', 422);
    }
    return $symbol;
}

function hashcodMarketInterval(mixed $value): string {
    if (!is_string($value) || !isset(HASHCOD_MARKET_INTERVALS[$value])) {
        throw new HashcodMarketInputError('El intervalo debe ser 1h, 4h, 1d o 1w.', 422);
    }
    return $value;
}

function hashcodMarketNormalizeInstrument(array $data): array {
    $symbol = hashcodMarketSymbol($data['symbol'] ?? null);
    $name = is_string($data['name'] ?? null) ? trim($data['name']) : '';
    $kind = $data['kind'] ?? null;
    $source = $data['source'] ?? null;
    $active = $data['active'] ?? null;
    if (strlen($name) > 320 || preg_match('/^[^\p{C}]{1,80}$/uD', $name) !== 1) {
        throw new HashcodMarketInputError('Introduce un nombre de hasta 80 caracteres.', 422);
    }
    if (!in_array($kind, ['forex', 'index', 'stock', 'crypto', 'commodity'], true)
        || !in_array($source, ['demo', 'import'], true) || !is_bool($active)) {
        throw new HashcodMarketInputError('Selecciona una categoría, una fuente y un estado válidos.', 422);
    }
    return ['symbol'=>$symbol, 'name'=>$name, 'kind'=>$kind, 'source'=>$source, 'active'=>$active, 'updatedAt'=>time()];
}

function hashcodMarketPrice(mixed $value, bool $volume = false): ?float {
    if (!is_int($value) && !is_float($value) && !(is_string($value) && strlen($value) <= 32 && is_numeric($value))) {
        return null;
    }
    $price = (float)$value;
    $min = $volume ? 0.0 : 1e-12;
    return is_finite($price) && $price >= $min && $price <= 1e16 ? $price : null;
}

/** Mirrors the data contract of Calibrain Harness's Bar snapshot (UTC epoch seconds, chronological, closed bars). */
function hashcodMarketNormalizeCandles(mixed $data, string $interval, ?int $now = null): array {
    $seconds = HASHCOD_MARKET_INTERVALS[hashcodMarketInterval($interval)];
    $now ??= time();
    if (!is_array($data) || !array_is_list($data) || !$data || count($data) > HASHCOD_MARKET_MAX_BARS) {
        throw new HashcodMarketInputError('Envía entre 1 y 2,000 velas.', 422);
    }
    $normalized = [];
    foreach ($data as $offset => $candle) {
        $bar = hashcodMarketNormalizeBar($candle, $seconds, $now);
        if ($bar === null || isset($normalized[$bar['time']])) {
            throw new HashcodMarketInputError('Vela incompleta, inválida o duplicada en la fila ' . ($offset + 1) . '.', 422);
        }
        $normalized[$bar['time']] = $bar;
    }
    ksort($normalized, SORT_NUMERIC);
    return array_values($normalized);
}

function hashcodMarketNormalizeBar(mixed $raw, int $seconds, int $now): ?array {
    if (!is_array($raw)) return null;
    $time = $raw['time'] ?? null;
    if (is_string($time) && preg_match('/^[0-9]{1,10}$/D', $time) === 1) $time = (int)$time;
    if (!is_int($time) || $time < 1 || $time > $now - $seconds || ($raw['closed'] ?? true) !== true) return null;
    $open = hashcodMarketPrice($raw['open'] ?? null);
    $high = hashcodMarketPrice($raw['high'] ?? null);
    $low = hashcodMarketPrice($raw['low'] ?? null);
    $close = hashcodMarketPrice($raw['close'] ?? null);
    if ($open === null || $high === null || $low === null || $close === null) return null;
    if ($low > min($open, $close) || $high < max($open, $close)) return null;
    $result = compact('time', 'open', 'high', 'low', 'close');
    if (isset($raw['volume'])) {
        $volume = hashcodMarketPrice($raw['volume'], true);
        if ($volume === null) return null;
        $result['volume'] = $volume;
    }
    return $result;
}

function hashcodMarketDecode(?string $value): array {
    if ($value === null) return [];
    $decoded = json_decode($value, true, 32, JSON_THROW_ON_ERROR);
    if (!is_array($decoded)) throw new RuntimeException('invalid_market_storage_record');
    return $decoded;
}

function hashcodMarketCatalog(bool $admin): array {
    $catalog = [];
    foreach (HASHCOD_MARKET_DEMOS as $symbol => [$name, $kind]) {
        $catalog[$symbol] = ['symbol'=>$symbol, 'name'=>$name, 'kind'=>$kind, 'source'=>'demo', 'active'=>true];
    }
    if (sharedKvEnabled()) {
        $catalog = array_replace($catalog, hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_CATALOG_NS, 'instruments')));
    }
    return $admin ? $catalog : array_filter($catalog, static fn (array $instrument): bool => $instrument['active'] === true);
}

function hashcodMarketRequireWritable(): void {
    if (!sharedKvEnabled()) throw new HashcodMarketInputError('El almacenamiento del mercado no está configurado.', 503);
}

function hashcodMarketSave(array $instrument): void {
    hashcodMarketRequireWritable();
    sharedKvUpdate(HASHCOD_MARKET_CATALOG_NS, 'instruments', static function (?string $current) use ($instrument): array {
        $overrides = hashcodMarketDecode($current);
        $symbol = $instrument['symbol'];
        $total = count($overrides + HASHCOD_MARKET_DEMOS);
        if (!isset($overrides[$symbol]) && !isset(HASHCOD_MARKET_DEMOS[$symbol]) && $total >= HASHCOD_MARKET_MAX_INSTRUMENTS) {
            throw new HashcodMarketInputError('Se alcanzó el límite de instrumentos del catálogo.', 409);
        }
        $overrides[$symbol] = $instrument;
        return ['write', json_encode($overrides, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
    }, true);
}

function hashcodMarketImport(string $symbol, string $interval, array $candles): int {
    hashcodMarketRequireWritable();
    $instrument = hashcodMarketCatalog(true)[$symbol] ?? null;
    if ($instrument === null) throw new HashcodMarketInputError('No se encontró el instrumento.', 404);
    if ($instrument['source'] !== 'import') throw new HashcodMarketInputError('Selecciona la fuente Importación para este instrumento.', 409);

    $count = 0;
    sharedKvUpdate(HASHCOD_MARKET_SERIES_NS, $symbol . '|' . $interval, static function (?string $current) use ($candles, &$count): array {
        // Calibrain upserts timestamped bars and bounds series length. Serialize corrections per instrument and interval.
        $indexed = array_column(hashcodMarketDecode($current), null, 'time');
        foreach ($candles as $bar) $indexed[$bar['time']] = $bar;
        ksort($indexed, SORT_NUMERIC);
        $series = array_slice(array_values($indexed), -HASHCOD_MARKET_MAX_BARS);
        $count = count($series);
        return ['write', json_encode($series, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION)];
    }, true);
    return $count;
}

function hashcodMarketHistory(array $instrument, string $interval): array {
    $seconds = HASHCOD_MARKET_INTERVALS[hashcodMarketInterval($interval)];
    $symbol = $instrument['symbol'];
    if ($instrument['source'] === 'demo') {
        $candles = hashcodMarketDemoSeries($instrument, $interval);
        $availableIntervals = array_keys(HASHCOD_MARKET_INTERVALS);
    } else {
        $prefix = $symbol . '|';
        $keys = sharedKvList(HASHCOD_MARKET_SERIES_NS, $prefix, count(HASHCOD_MARKET_INTERVALS));
        $availableIntervals = array_values(array_filter(array_keys(HASHCOD_MARKET_INTERVALS),
            static fn (string $id): bool => in_array($prefix . $id, $keys, true)));
        $candles = hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_SERIES_NS, $prefix . $interval));
    }
    $last = $candles ? $candles[count($candles) - 1] : null;
    $asOf = $last === null ? null : $last['time'] + $seconds;
    return compact('instrument', 'candles', 'interval', 'asOf', 'availableIntervals');
}

function hashcodMarketDemoClose(float $base, int $seed, int $hour): float {
    $noise = (crc32($seed . '|' . $hour) % 1001) / 1000.0 - 0.5;
    $trend = 0.06 * sin($hour / 1500 + $seed) + 0.03 * cos($hour / 360 + $seed / 17);
    return round($base * (1 + $trend + 0.012 * sin($hour / 75) + 0.005 * $noise), 6);
}

function hashcodMarketDemoSeries(array $instrument, string $interval): array {
    $hours = intdiv(HASHCOD_MARKET_INTERVALS[$interval], 3600);
    $count = $interval === '1w' ? 52 : 180;
    $symbol = $instrument['symbol'];
    $seed = crc32($symbol);
    $base = HASHCOD_MARKET_DEMOS[$symbol][2] ?? (80.0 + $seed % 500);
    $hour = -$hours * $count;
    $close = hashcodMarketDemoClose($base, $seed, $hour);
    $series = [];
    for ($i = 0; $i < $count; $i++) {
        $time = HASHCOD_MARKET_DEMO_CUTOFF + $hour * 3600;
        $open = $high = $low = $close;
        $volume = 0;
        for ($h = 0; $h < $hours; $h++, $hour++) {
            $previous = $close;
            $close = hashcodMarketDemoClose($base, $seed, $hour + 1);
            $wick = $base * (0.0004 + (crc32($hour . ':' . $seed) % 1000) / 650000);
            $high = max($high, max($previous, $close) + $wick);
            $low = min($low, min($previous, $close) - $wick);
            $volume += 250 + (crc32($seed . '-' . $hour) % 3500);
        }
        $bar = ['time'=>$time, 'open'=>$open, 'high'=>round($high, 6), 'low'=>round($low, 6), 'close'=>$close];
        if (in_array($instrument['kind'], ['stock', 'crypto'], true)) $bar['volume'] = $volume;
        $series[] = $bar;
    }
    return $series;
}
