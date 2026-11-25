<?php
declare(strict_types=1);

// The feature uses the shared KV interface. Keep this unit test independent of production data.
$kv = [];
$writable = false;
function sharedKvEnabled(): bool { return $GLOBALS['writable']; }
function sharedKvGet(string $ns, string $key): ?string { return $GLOBALS['kv'][$ns][$key] ?? null; }
function sharedKvList(string $ns, string $prefix, int $limit): array {
    return array_slice(array_values(array_filter(array_keys($GLOBALS['kv'][$ns] ?? []), fn ($key) => str_starts_with($key, $prefix))), 0, $limit);
}
function sharedKvUpdate(string $ns, string $key, callable $fn, bool $create = false): bool {
    $current = sharedKvGet($ns, $key);
    if ($current === null && !$create) return false;
    [$operation, $value] = $fn($current);
    if ($operation === 'write') $GLOBALS['kv'][$ns][$key] = $value;
    return true;
}

require dirname(__DIR__) . '/hashcod-market-lib.php';

function marketCheck(bool $ok, string $label): void {
    if (!$ok) throw new RuntimeException($label);
}

function marketReject(callable $run, int $code): void {
    try { $run(); }
    catch (HashcodMarketInputError $error) { marketCheck($error->getCode() === $code, 'error status'); return; }
    throw new RuntimeException('Expected validation failure: ' . $code);
}

marketCheck(hashcodMarketCatalog(false) === [], 'market starts empty when real storage is unavailable');

$candidate = ['symbol'=>' nasdaq:TEST ', 'name'=>'  Instrumento válido  ', 'provider'=>' Exchange feed ', 'kind'=>'stock', 'source'=>'import', 'active'=>true];
$instrument = hashcodMarketNormalizeInstrument($candidate);
marketCheck($instrument['symbol'] === 'NASDAQ:TEST' && $instrument['name'] === 'Instrumento válido' && $instrument['provider'] === 'Exchange feed', 'normalize metadata');
marketReject(fn () => hashcodMarketNormalizeInstrument(array_replace($candidate, ['symbol'=>'../bad'])), 422);
marketReject(fn () => hashcodMarketNormalizeInstrument(array_replace($candidate, ['active'=>'false'])), 422);
marketReject(fn () => hashcodMarketNormalizeInstrument(array_replace($candidate, ['source'=>'demo'])), 422);
marketReject(fn () => hashcodMarketNormalizeInstrument(array_replace($candidate, ['provider'=>''])), 422);
marketReject(fn () => hashcodMarketSave($instrument), 503);

$writable = true;
$kv['market-catalog']['instruments'] = json_encode(['OLD'=>['source'=>'demo','active'=>true]]);
marketCheck(hashcodMarketCatalog(false) === [], 'ignore old namespaces');
hashcodMarketSave($instrument);
marketCheck(isset(hashcodMarketCatalog(false)[$instrument['symbol']]), 'active instrument published');
hashcodMarketSave(array_replace($instrument, ['active'=>false]));
marketCheck(!isset(hashcodMarketCatalog(false)[$instrument['symbol']]) && isset(hashcodMarketCatalog(true)[$instrument['symbol']]), 'hidden instrument is admin only');

$base = ['time'=>1735776000,'open'=>12,'high'=>16,'low'=>10,'close'=>15,'volume'=>'123.5'];
$older = array_replace($base, ['time'=>$base['time'] - 86400]);
$series = hashcodMarketNormalizeCandles([$base, $older], '1d', $base['time'] + 86400);
marketCheck($series[0]['time'] === $older['time'] && $series[1]['volume'] === 123.5, 'ordered numeric closed OHLCV');
marketReject(fn () => hashcodMarketNormalizeCandles([$base, $base], '1d', $base['time'] + 86400), 422);
marketReject(fn () => hashcodMarketNormalizeCandles([$base], '1d', $base['time'] + 1), 422);
marketReject(fn () => hashcodMarketNormalizeCandles([array_replace($base, ['high'=>8])], '1d', $base['time'] + 86400), 422);
marketReject(fn () => hashcodMarketNormalizeCandles([array_replace($base, ['time'=>1735776000000])], '1d', time()), 422);
marketReject(fn () => hashcodMarketImport('MISSING', '1d', $series), 404);

marketCheck(hashcodMarketImport($instrument['symbol'], '1d', $series) === 2, 'initial import');
$correction = array_replace($series[1], ['close'=>13.0]);
marketCheck(hashcodMarketImport($instrument['symbol'], '1d', [$correction]) === 2, 'correction replaces a timestamp');
$history = hashcodMarketHistory($instrument, '1d');
marketCheck($history['candles'][1]['close'] === 13.0 && $history['availableIntervals'] === ['1d'] && $history['asOf'] === $base['time'] + 86400, 'stored history and available intervals');
marketCheck(hashcodMarketHistory($instrument, '4h')['candles'] === [], 'no fabricated candles for imports');
marketCheck(hashcodMarketHistory(array_replace($instrument, ['provider'=>'Another source']), '1d')['candles'] === [], 'changing provider cannot relabel older prices');

$index = array_replace($instrument, ['symbol'=>'INDEX', 'kind'=>'index']);
$signature = 'def keep(time, open, high, low, close, volume):';
marketReject(fn () => hashcodMarketSave($index), 422);
marketReject(fn () => hashcodMarketSave($index, $signature . ' return tradable(close)'), 422);
marketReject(fn () => hashcodMarketSave($index, $signature . "\n    return True\n    return False"), 422);
marketReject(fn () => hashcodMarketSave($index, $signature . ' return (close > open).__class__'), 422);
marketReject(fn () => hashcodMarketSave($index, $signature . ' return 1'), 422);
$view = hashcodMarketSave($index, $signature . "\n    return close > 14 and (volume is None or volume >= 100)");
marketCheck($view['hasRecipe'] && !array_key_exists('recipe', $view), 'recipe never returned as source');
marketCheck(hashcodMarketSave($index)['hasRecipe'], 'editing metadata preserves recipe');
hashcodMarketImport('INDEX', '1d', [$series[0], $correction]);
$indexRecord = hashcodMarketCatalog(false)['INDEX'];
$indexView = hashcodMarketHistory($indexRecord, '1d');
marketCheck($indexView['candles'] === [$series[0]] && !isset($indexView['instrument']['recipe']), 'filter only removes rows and does not change timestamps or prices');
hashcodMarketSave($index, $signature . ' return True');
$restored = hashcodMarketHistory(hashcodMarketCatalog(false)['INDEX'], '1d')['candles'];
marketCheck($restored === [$series[0], $correction], 'new recipe projects untouched import');

echo "Hashcod Market catalog and candle tests passed.\n";
