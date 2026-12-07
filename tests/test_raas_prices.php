<?php
declare(strict_types=1);
// Precios RaaS que pone el administrador (platform-raas-lib.php: raasSetPrice, raasCatalog), con el almacén de archivos real (sin Redis ni
// base de datos): el precio nuevo rige desde el cambio, los usos de antes se quedan con el suyo (una línea por precio), volver al de
// partida funciona, los límites se cumplen y la vista del administrador dice lo mismo.
//   php tests/test_raas_prices.php                                      (contadores en archivo)
//   RAAS_TEST_REDIS=redis://127.0.0.1:6390/0 php tests/test_raas_prices.php  (contadores en un Redis real, como en producción)
$redis = (string)getenv('RAAS_TEST_REDIS');
putenv($redis !== '' ? "REDIS_URL=$redis" : 'REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/platform-raas-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
function lines(array $summary, string $key): array { return array_values(array_filter($summary['items'], fn($i) => $i['key'] === $key)); }
function throws(callable $fn, string $needle): bool { try { $fn(); } catch (InvalidArgumentException $e) { return str_contains($e->getMessage(), $needle); } return false; }

require_once dirname(__DIR__) . '/shared-kv.php';
check(sharedStateConfigured() === ($redis !== '') && !sharedKvEnabled(), $redis !== '' ? 'contadores en Redis, precios en archivo' : 'la prueba usa el almacén de archivos');
$file = raasPricesFile();
$saved = is_file($file) ? file_get_contents($file) : null;
@unlink($file);
raasPriceDoc(true);
$bucket = bin2hex(random_bytes(16));
// check() sale con exit(), que no pasa por finally: la limpieza va al cierre del proceso
register_shutdown_function(function () use ($file, $saved, $redis, &$bucket) {
    @unlink(raasFile($bucket));
    if ($redis !== '') foreach (['3-2', '3-2@300', '3-2@199', '3-2@250'] as $k) sharedStateDel('raas', raasRedisKey($bucket, raasCurrentMonth(), $k));
    if ($saved !== null) file_put_contents($file, $saved); else @unlink($file);
});
{
    // sin cambios: los precios de partida
    check(raasCatalog() === raasDefaultCatalog(), 'sin cambios, rigen los precios de partida');
    check(raasPrice('3-2') === 1.99 && raasCounterKey('3-2') === '3-2@199', 'Hashcod Craft US$1.99, contado como «3-2@199»');

    check(array_map('raasPrice', ['1-2', '1-3', 'm-skills', 'm-cloudroom', '5-1', 'm-jupyter', 'psot-cert'])
        === [0.20, 0.60, 0.60, 0.99, 1.49, 0.50, 67.0], 'tarifas de partida para todas las categorías');
    // Dos usos a US$1.99; el administrador cambia Craft a US$2.50 y hay un uso más.
    raasRecordClick($bucket, '3-2');
    raasRecordClick($bucket, '3-2');
    $set = raasSetPrice('3-2', 2.5, 'admin-a');
    check($set['price'] === 2.5 && $set['change']['from'] === 1.99 && $set['change']['to'] === 2.5, 'cambio registrado: de US$1.99 a US$2.50');
    check(raasPrice('3-2') === 2.5 && raasCatalog()['3-2'] === ['Hashcod Craft', 2.5], 'el precio nuevo rige');
    check(raasDefaultCatalog()['3-2'][1] === 1.99, 'el de partida no cambia');
    raasRecordClick($bucket, '3-2');
    $s = raasRead($bucket);
    $craft = lines($s, '3-2');
    usort($craft, fn($a, $b) => $b['price'] <=> $a['price']);
    check(count($craft) === 2, 'una línea por precio: ' . json_encode($craft));
    check($craft[1] === ['key' => '3-2', 'label' => 'Hashcod Craft', 'count' => 2, 'price' => 1.99, 'usd' => 3.98], 'los dos usos de antes siguen a US$1.99');
    check($craft[0] === ['key' => '3-2', 'label' => 'Hashcod Craft', 'count' => 1, 'price' => 2.5, 'usd' => 2.5], 'el uso de después, a US$2.50');
    check($s['totalUsd'] === 6.48 && $s['totalClicks'] === 3, 'total del mes US$6.48 (nunca hacia atrás)');
    check(array_column($s['prices'], 'price', 'label')['Hashcod Craft'] === 2.5, 'la lista pública de precios dice US$2.50');

    // Los contadores históricos conservan su precio original, con o sin centavos en la clave.
    if ($redis !== '') {
        foreach (['3-2', '3-2@300'] as $key) sharedStateIncr('raas', raasRedisKey($bucket, raasCurrentMonth(), $key), 1, 600);
    } else {
        $data = json_decode((string)file_get_contents(raasFile($bucket)), true);
        $data[raasCurrentMonth()]['3-2'] = 1;
        $data[raasCurrentMonth()]['3-2@300'] = 1;
        file_put_contents(raasFile($bucket), json_encode($data));
    }
    $legacy = array_values(array_filter(lines(raasRead($bucket), '3-2'), fn($i) => $i['price'] === 3.0));
    check($legacy[0]['count'] === 2 && $legacy[0]['usd'] === 6.0, 'los dos contadores antiguos conservan sus US$3.00');

    // sube otra herramienta, después vuelve al de partida
    raasSetPrice('m-jupyter', 25, 'admin-a');
    check(raasPrice('m-jupyter') === 25.0, 'Jupyter MFA: US$25 por entrada');
    $back = raasSetPrice('m-jupyter', null, 'admin-b');
    check($back['price'] === 0.50 && raasPrice('m-jupyter') === 0.50, 'restablecer: vuelve a US$0.50');
    $doc = json_decode((string)file_get_contents($file), true);
    check(!isset($doc['prices']['m-jupyter']) && $doc['prices']['3-2'] === 250, 'el documento solo guarda lo que difiere del de partida');
    check(raasPriceVariants('m-jupyter') === [50, 2000, 2500], 'se recuerdan los precios que tuvo (para leer sus contadores): ' . json_encode(raasPriceVariants('m-jupyter')));
    check(raasSetPrice('3-2', 2.5, 'admin-a')['change'] === null, 'poner el mismo precio no anota un cambio');
    check(raasSetPrice('1-4', 0, 'admin-a')['price'] === 0.0 && raasPrice('1-4') === 0.0, 'una herramienta puede ser gratis (US$0.00)');
    raasSetPrice('1-4', null, 'admin-a');
    check(raasSetPrice('m-pdf', 0.25, 'admin-a')['change'] === null, 'poner el precio de partida no cambia nada');

    // límites
    check(throws(fn() => raasSetPrice('no-existe', 1, 'x'), 'no existe'), 'herramienta desconocida: rechazada');
    check(throws(fn() => raasSetPrice('3-2', -0.01, 'x'), 'entre US$0.00 y US$100.00'), 'precio negativo: rechazado');
    check(throws(fn() => raasSetPrice('3-2', 100.01, 'x'), 'entre US$0.00 y US$100.00'), 'más de US$100: rechazado');
    check(throws(fn() => raasSetPrice('3-2', NAN, 'x'), 'entre'), 'NaN: rechazado');
    check(raasSetPrice('psot-cert', 100, 'x')['price'] === 100.0, 'US$100.00 justo: aceptado');
    raasSetPrice('psot-cert', null, 'x');

    // lo que ve el administrador
    $view = raasPriceAdminView();
    $byKey = array_column($view['tools'], null, 'key');
    check(count($view['tools']) === count(raasDefaultCatalog()) && $view['max'] === 100.0, 'todas las herramientas, con el tope');
    check($byKey['3-2']['price'] === 2.5 && $byKey['3-2']['default'] === 1.99 && $byKey['3-2']['changed'] === true && $byKey['3-2']['changedAt'] > 0, 'Craft: cambiado, con su fecha');
    check($byKey['m-jupyter']['changed'] === false && $byKey['m-jupyter']['unit'] === 'entrada' && $byKey['m-jupyter']['group'] === 'server' && $byKey['m-jupyter']['durationSeconds'] === 10800, 'Jupyter: de partida, por entrada, lo cobra el servidor');
    check($byKey['psot-cert']['unit'] === 'certificado' && $byKey['1-1']['group'] === 'gitbook' && $byKey['m-pdf']['group'] === 'toolbar', 'grupos y unidades');
    check($view['log'][0]['key'] === 'psot-cert' && $view['log'][0]['to'] === 67.0 && count($view['log']) === 7, 'historial: lo último primero (' . count($view['log']) . ' cambios)');
    check(raasSummarize([])['prices']['m-jupyter']['durationSeconds'] === 10800, 'el catálogo público también incluye las tres horas');
    check(!str_contains(json_encode($view), 'admin-a'), 'el historial público no lleva quién lo cambió');
}
echo "raas prices: $count checks passed (" . ($redis !== '' ? 'Redis' : 'archivo') . ")\n";
