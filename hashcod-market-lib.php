<?php
declare(strict_types=1);

const HASHCOD_MARKET_INTERVALS = ['1s' => 1, '1h' => 3600, '4h' => 14400, '1d' => 86400, '1w' => 604800];
const HASHCOD_MARKET_MAX_BARS = 2000;
const HASHCOD_MARKET_MAX_INSTRUMENTS = 250;
// Separate storage from pre-release synthetic examples. Existing records are not modified.
const HASHCOD_MARKET_CATALOG_NS = 'market-real-catalog';
const HASHCOD_MARKET_SERIES_NS = 'market-real-candles';

final class HashcodMarketInputError extends RuntimeException {}
require_once __DIR__ . '/hashcod-market-recipe.php';
require_once __DIR__ . '/hashcod-market-runner.php';
require_once __DIR__ . '/hashcod-market-assets.php';
require_once __DIR__ . '/hashcod-market-tokenization.php';

function hashcodMarketSymbol(mixed $value): string {
    $symbol = is_string($value) ? strtoupper(trim($value)) : '';
    if (preg_match('/^[A-Z0-9][A-Z0-9._:-]{0,23}$/D', $symbol) !== 1) {
        throw new HashcodMarketInputError('Introduce un símbolo válido de hasta 24 caracteres.', 422);
    }
    return $symbol;
}

function hashcodMarketInterval(mixed $value): string {
    if (!is_string($value) || !isset(HASHCOD_MARKET_INTERVALS[$value])) {
        throw new HashcodMarketInputError('El intervalo debe ser 1s, 1h, 4h, 1d o 1w.', 422);
    }
    return $value;
}

/** Only small PNG thumbnails are public; never accept URLs, SVG or arbitrary markup. */
function hashcodMarketNormalizeLogo(mixed $value): ?string {
    if ($value === null || $value === '') return null;
    $prefix = 'data:image/png;base64,';
    if (!is_string($value) || strlen($value) > 60000 || !str_starts_with($value, $prefix)) throw new HashcodMarketInputError('Logotipo PNG no válido.', 422);
    $bytes = base64_decode(substr($value, strlen($prefix)), true);
    $image = is_string($bytes) ? @getimagesizefromstring($bytes) : false;
    if (!$image || $image[2] !== IMAGETYPE_PNG || $image[0] !== 96 || $image[1] !== 96 || strlen($bytes) > 44000) throw new HashcodMarketInputError('El logotipo debe ser PNG de 96 × 96 píxeles.', 422);
    return $prefix . base64_encode($bytes);
}

function hashcodMarketNormalizeInstrument(array $data): array {
    $symbol = hashcodMarketSymbol($data['symbol'] ?? null);
    $name = is_string($data['name'] ?? null) ? trim($data['name']) : '';
    $provider = ($data['kind'] ?? '') === 'index' && ($data['recipeMode'] ?? '') === 'assets' ? 'Hashcod Digital Assets' : (is_string($data['provider'] ?? null) ? trim($data['provider']) : '');
    $kind = $data['kind'] ?? null;
    $source = $data['source'] ?? 'import';
    $active = $data['active'] ?? null;
    $recipeMode = $data['recipeMode'] ?? 'filter';
    $runnerMode = $data['runnerMode'] ?? 'live';
    if (!in_array($runnerMode, ['live','demo'], true)) throw new HashcodMarketInputError('Modo de ejecución no válido.', 422);
    if (!in_array($recipeMode, ['filter', 'runner', 'assets'], true)) throw new HashcodMarketInputError('Tipo de algoritmo no válido.', 422);
    if (strlen($name) > 320 || preg_match('/^[^\p{C}]{1,80}$/uD', $name) !== 1) {
        throw new HashcodMarketInputError('Introduce un nombre de hasta 80 caracteres.', 422);
    }
    if (strlen($provider) > 320 || preg_match('/^[^\p{C}]{1,80}$/uD', $provider) !== 1) {
        throw new HashcodMarketInputError('Identifica la fuente original de los datos con un nombre de hasta 80 caracteres.', 422);
    }
    if (!in_array($kind, ['forex', 'index', 'stock', 'crypto', 'commodity'], true)
        || !in_array($source, ['import','assets'], true) || ($source === 'assets' && ($kind !== 'index' || $recipeMode !== 'assets')) || !is_bool($active)) {
        throw new HashcodMarketInputError('Selecciona una categoría, una fuente y un estado válidos.', 422);
    }
    $record = ['symbol'=>$symbol, 'name'=>$name, 'provider'=>$provider, 'kind'=>$kind, 'source'=>$source, 'active'=>$active, 'recipeMode'=>$kind === 'index' ? $recipeMode : 'filter', 'runnerMode'=>$kind === 'index' && $recipeMode === 'runner' ? $runnerMode : 'live', 'synthetic'=>$kind === 'index' && $recipeMode === 'runner' && $runnerMode === 'demo', 'updatedAt'=>time()];
    if ($kind === 'index' && $recipeMode === 'assets') {
        $record['source'] = 'assets'; $record['provider'] = 'Hashcod Digital Assets'; $record['runnerMode'] = 'live'; $record['synthetic'] = false;
        $record['members'] = hmAssetComposition($data['members'] ?? null);
        $record['compositionAt'] = time();
    }
    if (array_key_exists('logo', $data)) $record['logo'] = hashcodMarketNormalizeLogo($data['logo']);
    $feed = hashcodMarketNormalizeFeed($data['feed'] ?? null);
    if ($feed !== null) {
        if ($record['kind'] !== 'index' || $record['recipeMode'] !== 'runner' || $record['runnerMode'] !== 'live') {
            throw new HashcodMarketInputError('La conexión con un proveedor solo se usa en índices Python con cotizaciones reales.', 422);
        }
        $record['feed'] = $feed;
        // La fuente queda identificada sin ambigüedad: las velas guardadas se separan por proveedor (hashcodMarketSeriesPrefix).
        $record['provider'] = HASHCOD_MARKET_FEEDS[$feed['source']]['label'] . ' · ' . $feed['product'];
    }
    return $record;
}

/** Proveedores de cotizaciones que el conector integrado (scripts/market-provider.php) sabe escuchar en tiempo real. */
const HASHCOD_MARKET_FEEDS = [
    'coinbase' => ['label' => 'Coinbase Exchange', 'product' => '/^[A-Z0-9]{2,10}-[A-Z0-9]{2,10}$/'],
];

function hashcodMarketNormalizeFeed(mixed $value): ?array {
    if ($value === null || $value === '' || $value === []) return null;
    $source = is_array($value) ? ($value['source'] ?? null) : null;
    $product = is_array($value) && is_string($value['product'] ?? null) ? strtoupper(trim($value['product'])) : '';
    if (!is_string($source) || !isset(HASHCOD_MARKET_FEEDS[$source]) || preg_match(HASHCOD_MARKET_FEEDS[$source]['product'], $product) !== 1) {
        throw new HashcodMarketInputError('Indica un proveedor y un par válidos, por ejemplo BTC-USD.', 422);
    }
    return ['source' => $source, 'product' => $product];
}

/** Último cierre guardado en la serie de 1 segundo: el algoritmo lo recibe al arrancar para continuar sin salto. */
function hashcodMarketLastClose(array $instrument): ?float {
    try {
        $bars = hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_SERIES_NS, hashcodMarketSeriesPrefix($instrument) . '1s'));
    } catch (Throwable) {
        return null;
    }
    $close = end($bars)['close'] ?? null;
    return is_float($close) || is_int($close) ? (float)$close : null;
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

function hashcodMarketInstrumentView(array $record): array {
    unset($record['owner']);   // el titular de un índice de tokenización no se publica
    $record['runnerMode'] = $record['runnerMode'] ?? 'live';
    $record['synthetic'] = ($record['recipeMode'] ?? '') === 'runner' && $record['runnerMode'] === 'demo';
    $record['hasRecipe'] = isset($record['recipe']);
    unset($record['recipe']);
    return $record;
}

function hashcodMarketCatalog(bool $admin): array {
    $catalog = sharedKvEnabled() ? hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_CATALOG_NS, 'instruments')) : [];
    if ($admin) return $catalog;
    // Los índices de tokenización son privados: su titular los ve siempre; el resto de cuentas, solo si se publican.
    $uid = function_exists('hashcodAuthSession') ? (string)(hashcodAuthSession()['uid'] ?? '') : '';
    return array_filter($catalog, static fn (array $instrument): bool => $instrument['active'] === true
        || ($uid !== '' && ($instrument['recipeMode'] ?? '') === 'tokenization' && hash_equals((string)($instrument['owner'] ?? ''), $uid)));
}

function hashcodMarketRequireWritable(): void {
    if (!sharedKvEnabled()) throw new HashcodMarketInputError('El almacenamiento del mercado no está configurado.', 503);
}

function hashcodMarketSave(array $instrument, mixed $recipe = null): array {
    hashcodMarketRequireWritable();
    if ($recipe !== null && (!is_string($recipe) || trim($recipe) === '')) throw new HashcodMarketInputError('El archivo .py está vacío o no es válido.', 422);
    if ($recipe !== null && ($instrument['recipeMode'] ?? 'filter') === 'filter') HashcodMarketRecipe::compile($recipe);
    $saved = null;
    $eligible = ($instrument['recipeMode'] ?? '') === 'assets' && !empty($instrument['active']) ? array_column(hmAssetCatalog(),null,'id') : [];
    if (($instrument['recipeMode'] ?? '') === 'assets' && empty($instrument['active'])) $eligible = array_column(hmAssetCatalog(),null,'id');
    sharedKvUpdate(HASHCOD_MARKET_CATALOG_NS, 'instruments', static function (?string $current) use ($instrument, $recipe, $eligible, &$saved): array {
        $catalog = hashcodMarketDecode($current);
        $symbol = $instrument['symbol'];
        if (!isset($catalog[$symbol]) && count($catalog) >= HASHCOD_MARKET_MAX_INSTRUMENTS) {
            throw new HashcodMarketInputError('Se alcanzó el límite de instrumentos del catálogo.', 409);
        }
        $old = $catalog[$symbol] ?? null;
        if (($old['recipeMode'] ?? '') === 'assets' && ($instrument['recipeMode'] ?? '') !== 'assets') throw new HashcodMarketInputError('No se puede cambiar el motor de un índice de activos ya creado.',409);
        if (($instrument['recipeMode'] ?? '') === 'assets' && (($old['recipeMode'] ?? '') !== 'assets' || !empty($instrument['active']))) {
            foreach ($instrument['members'] as $member) if (!isset($eligible[$member['id']])) throw new HashcodMarketInputError('Hay activos sin autorización vigente.',409);
        }
        $previousRecipe = $catalog[$symbol]['recipe'] ?? null;
        if (($catalog[$symbol]['recipeMode'] ?? 'filter') !== ($instrument['recipeMode'] ?? 'filter')) $previousRecipe = null;
        $currentRecipe = ($recipe === null || $recipe === '') ? $previousRecipe : $recipe;
        if ($instrument['kind'] === 'index' && ($instrument['recipeMode'] ?? '') !== 'assets' && $currentRecipe === null) {
            throw new HashcodMarketInputError('Para crear un índice, adjunta su filtro .py.', 422);
        }
        $record = $instrument;
        if (($record['recipeMode'] ?? '') === 'assets') {
            if ($recipe !== null) throw new HashcodMarketInputError('Los índices de activos no ejecutan Python.',422);
            $previous = $catalog[$symbol] ?? null;
            if (($previous['recipeMode'] ?? '') === 'assets') {
                if ($previous['members'] !== $record['members']) throw new HashcodMarketInputError('Para cambiar la composición crea un nuevo símbolo; se preserva el historial.',409);
                $record['compositionAt'] = $previous['compositionAt'];
            }
            $currentRecipe = null;
        }
        if (!array_key_exists('logo', $record) && isset($catalog[$symbol]['logo'])) $record['logo'] = $catalog[$symbol]['logo'];
        if ($currentRecipe !== null) $record['recipe'] = $currentRecipe;
        $catalog[$symbol] = $record;
        $saved = hashcodMarketInstrumentView($record);
        return ['write', json_encode($catalog, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)];
    }, true);
    if ($saved === null) throw new RuntimeException('market_catalog_write_failed');
    return $saved;
}

function hashcodMarketSeriesPrefix(array $instrument): string {
    // A provider change never relabels candles already stored for another provider.
    $providerKey = $instrument['provider'];
    if (($instrument['runnerMode'] ?? 'live') === 'demo') $providerKey = "synthetic\0" . $providerKey . "\0" . hash('sha256', $instrument['recipe'] ?? '');
    return $instrument['symbol'] . '|' . hash('sha256', $providerKey) . '|';
}

function hashcodMarketImport(string $symbol, string $interval, array $candles): int {
    hashcodMarketRequireWritable();
    $instrument = hashcodMarketCatalog(true)[$symbol] ?? null;
    if ($instrument === null) throw new HashcodMarketInputError('No se encontró el instrumento.', 404);
    if (($instrument['recipeMode'] ?? '') === 'assets') throw new HashcodMarketInputError('El índice se calcula desde el diario económico; no admite velas importadas.',422);
    if (($instrument['runnerMode'] ?? 'live') === 'demo') throw new HashcodMarketInputError('Los índices sintéticos no admiten históricos de operaciones reales.', 422);
    $count = 0;
    sharedKvUpdate(HASHCOD_MARKET_SERIES_NS, hashcodMarketSeriesPrefix($instrument) . $interval, static function (?string $current) use ($candles, &$count): array {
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
    if (($instrument['recipeMode'] ?? '') === 'assets') return hmAssetIndexHistory($instrument,$interval);
    if (($instrument['recipeMode'] ?? '') === 'tokenization') return tokIndexHistory($instrument, $interval);
    $prefix = hashcodMarketSeriesPrefix($instrument);
    $keys = sharedKvList(HASHCOD_MARKET_SERIES_NS, $prefix, count(HASHCOD_MARKET_INTERVALS));
    $availableIntervals = array_values(array_filter(array_keys(HASHCOD_MARKET_INTERVALS),
        static fn (string $id): bool => in_array($prefix . $id, $keys, true)));
    $candles = hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_SERIES_NS, $prefix . $interval));
    if (isset($instrument['recipe']) && ($instrument['recipeMode'] ?? 'filter') === 'filter') {
        // Re-evaluate from the unchanged provider observations so catalog edits are consistent across all intervals.
        $filter = HashcodMarketRecipe::compile($instrument['recipe']);
        $candles = array_values(array_filter($candles, static fn (array $bar): bool => HashcodMarketRecipe::keeps($filter, $bar)));
    }
    $runner = null;
    if (($instrument['recipeMode'] ?? '') === 'runner' && isset($instrument['recipe'])) {
        try {
            $live = hashcodMarketRunnerStatus($instrument);
            $runner = ['state'=>$live['state'] ?? 'unknown', 'error'=>$live['error'] ?? null, 'synthetic'=>($instrument['runnerMode'] ?? 'live') === 'demo'];
            if (isset($live['mode']) && $live['mode'] !== ($instrument['runnerMode'] ?? 'live')) throw new HashcodMarketInputError('Modo de ejecución no coincide.', 503);
            if ($interval === '1s') {
                $bars = [];
                foreach ($live['candles'] ?? [] as $raw) {
                    $bar = hashcodMarketNormalizeBar($raw, 1, time());
                    if ($bar !== null) $bars[] = $bar;
                }
                if ($bars) {
                    $indexed = array_column($candles, null, 'time');
                    $changed = array_filter($bars, static fn (array $bar): bool => !isset($indexed[$bar['time']]) || $indexed[$bar['time']] != $bar);
                    if ($changed) {
                        sharedKvUpdate(HASHCOD_MARKET_SERIES_NS, $prefix . '1s', static function (?string $current) use ($changed): array {
                            $all = array_column(hashcodMarketDecode($current), null, 'time');
                            foreach ($changed as $bar) $all[$bar['time']] = $bar;
                            ksort($all, SORT_NUMERIC);
                            return ['write', json_encode(array_slice(array_values($all), -HASHCOD_MARKET_MAX_BARS), JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION)];
                        }, true);
                        $candles = hashcodMarketDecode(sharedKvGet(HASHCOD_MARKET_SERIES_NS, $prefix . $interval));
                    }
                    if (!in_array('1s', $availableIntervals, true)) $availableIntervals[] = '1s';
                }
            }
        } catch (HashcodMarketInputError $error) { $runner = ['state'=>'pending', 'error'=>$error->getMessage()]; }
    }
    // Synthetic history currently retains one-second closed candles only.
    if (($instrument['runnerMode'] ?? 'live') === 'demo' && $interval !== '1s') $candles = [];
    $last = $candles ? $candles[count($candles) - 1] : null;
    $asOf = $last === null ? null : $last['time'] + $seconds;
    $instrument = hashcodMarketInstrumentView($instrument);
    return compact('instrument', 'candles', 'interval', 'asOf', 'availableIntervals', 'runner');
}
