<?php
declare(strict_types=1);
// Límite de gasto RaaS (el teclado «Tu límite» bajo Horas pico), con la librería real y su almacén de archivos o un Redis real:
// guardar, quitar, validar, la cara del teclado, el freno por uso (sumando todos los buckets del mes) y Jupyter MFA (una entrada nueva que
// pasaría el límite no se abre ni se cobra; la que ya está abierta sigue).
//   php tests/test_raas_budget.php
//   RAAS_TEST_REDIS=redis://127.0.0.1:6390/0 php tests/test_raas_budget.php
$redis = (string)getenv('RAAS_TEST_REDIS');
putenv($redis !== '' ? "REDIS_URL=$redis" : 'REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/platform-raas-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
function throws(callable $fn, string $needle): bool { try { $fn(); } catch (InvalidArgumentException $e) { return str_contains($e->getMessage(), $needle); } return false; }

require_once dirname(__DIR__) . '/shared-kv.php';
check(sharedStateConfigured() === ($redis !== '') && !sharedKvEnabled(), 'almacén de la prueba');
$pricesFile = raasPricesFile(); $pricesSaved = is_file($pricesFile) ? file_get_contents($pricesFile) : null; @unlink($pricesFile); raasPriceDoc(true);
$_COOKIE = [];
$visitor = bin2hex(random_bytes(16));
$_COOKIE[PLATFORM_VISITS_COOKIE] = mldsaSeal(['kind' => 'visitor-v1', 'host' => mldsaHost(), 'id' => $visitor]);
$other = bin2hex(random_bytes(16));
register_shutdown_function(function () use ($visitor, $other, $redis, $pricesFile, $pricesSaved) {
    foreach ([$visitor, $other] as $b) {
        @unlink(raasFile($b)); @unlink(raasBudgetFile($b)); @unlink(raasDir() . '/' . $b . '.m-jupyter.entry');
        if ($redis !== '') { foreach (raasCatalog() as $k => $_) foreach (raasPriceVariants($k) as $c) sharedStateDel('raas', raasRedisKey($b, raasCurrentMonth(), "$k@$c")); sharedStateDel('claim:raas-entry', "$b:m-jupyter"); }
    }
    if ($pricesSaved !== null) file_put_contents($pricesFile, $pricesSaved); else @unlink($pricesFile);
});

check(raasBudgetOwner() === $visitor, 'sin cuenta, el límite es de este navegador');
check(raasBudgetGet($visitor) === ['limit' => null, 'avatar' => 'original', 'at' => null], 'sin límite guardado: ninguno, cara original');
check(raasBudgetAllows([$visitor], $visitor, '3-2'), 'sin límite, todo se abre');

// guardar, validar
check(throws(fn() => raasBudgetSet($visitor, 0.0), 'entre US$0.01'), 'US$0 no es un límite');
check(throws(fn() => raasBudgetSet($visitor, -5.0), 'entre US$0.01'), 'negativo: rechazado');
check(throws(fn() => raasBudgetSet($visitor, 10000000.0), 'US$9,999,999.99'), 'más de 7 cifras: rechazado');
check(throws(fn() => raasBudgetSet($visitor, NAN), 'entre'), 'NAN: rechazado');
check(throws(fn() => raasBudgetSet($visitor, false, 'gato'), 'no existe'), 'una cara que no existe: rechazada');
check(throws(fn() => raasBudgetSet('../x', 5.0), 'Sin cuenta'), 'dueño inválido: rechazado (no hay rutas raras)');
$b = raasBudgetSet($visitor, 3.40);
check($b['limit'] === 3.40 && $b['avatar'] === 'original' && is_int($b['at']), 'límite US$3.40 guardado');
$b = raasBudgetSet($visitor, false, 'mujer');
check($b['limit'] === 3.40 && $b['avatar'] === 'mujer', 'cambiar la cara no toca el límite');
check(raasBudgetGet($visitor)['avatar'] === 'mujer', 'la cara queda guardada');
check(raasBudgetGet($other)['limit'] === null, 'el límite de uno no es el de otro');

// el freno: Craft US$1.99 cabe una vez en US$3.40
check(raasBudgetAllows([$visitor], $visitor, '3-2'), 'US$0 + US$1.99 ≤ US$3.40: se abre');
raasRecordClick($visitor, '3-2');
check(!raasBudgetAllows([$visitor], $visitor, '3-2'), 'US$1.99 + US$1.99 > US$3.40: frenado');
check(raasBudgetAllows([$visitor], $visitor, '1-1'), 'algo más barato que quepa (US$0.49) sí se abre');
check(raasBudgetView($visitor, raasRead($visitor)) === ['limit' => 3.40, 'avatar' => 'mujer', 'savedAt' => raasBudgetGet($visitor)['at'], 'spent' => 1.99, 'left' => 1.41, 'max' => RAAS_BUDGET_MAX], 'la vista: gastado US$1.99, quedan US$1.41');
// lo cargado a otro bucket del mismo usuario (la cuenta) también cuenta
raasRecordClick($other, '1-1'); raasRecordClick($other, '1-1');
check(!raasBudgetAllows([$visitor, $other], $visitor, '1-1'), 'US$1.99 + 3×US$0.49 > US$3.40: se suma todo lo del mes');
// justo en el límite sí cabe
raasBudgetSet($visitor, 3.46);
check(raasBudgetAllows([$visitor, $other], $visitor, '1-1'), 'US$2.97 + US$0.49 = US$3.46: justo en el límite, se abre');
// un precio que el administrador pone gratis nunca se frena
raasBudgetSet($visitor, 0.01);
raasSetPrice('1-1', 0.0, 'test');
check(raasBudgetAllows([$visitor, $other], $visitor, '1-1'), 'una herramienta gratis no se frena');
raasSetPrice('1-1', null, 'test');
// quitar el límite
check(raasBudgetSet($visitor, null)['limit'] === null && raasBudgetGet($visitor)['avatar'] === 'mujer', 'quitar el límite deja la cara');
check(raasBudgetAllows([$visitor], $visitor, '3-2'), 'sin límite, se abre otra vez');

// Jupyter MFA (US$0.50 por tres horas): con US$2.20 de límite una entrada nueva no se abre ni se cobra
raasBudgetSet($visitor, 2.20);
$before = raasRead($visitor)['totalUsd'];
$refused = false;
try { raasChargeEntry('m-jupyter'); } catch (RaasBudgetExceeded $e) { $refused = $e->limit === 2.20; }
check($refused, 'Jupyter: una entrada nueva que pasaría el límite se rechaza (con el límite)');
check(raasRead($visitor)['totalUsd'] === $before, 'y no se cobra');
$entryKey = $visitor . ':m-jupyter';
if ($redis !== '') check(sharedStateGet('claim:raas-entry', $entryKey) === null, 'el rechazo no crea una entrada en Redis');
// con límite suficiente entra y cobra; dentro de la ventana, aunque luego baje el límite, es la misma entrada
raasBudgetSet($visitor, 100.0);
check(raasChargeEntry('m-jupyter') === true, 'con límite suficiente: entra y cobra US$0.50');
if ($redis !== '') {
    $ttl = fn() => sharedStateTry(fn(HashcodRedis $r) => $r->command(['TTL', sharedStateKey('claim:raas-entry', $entryKey)]));
    check($ttl() >= 10790 && $ttl() <= 10800, 'la primera entrada deja tres horas en Redis');
    sharedStateSetEx('claim:raas-entry', $entryKey, '1', 60);
    check(raasChargeEntry('m-jupyter') === false && $ttl() <= 60, 'volver a entrar no renueva la caducidad');
}
raasBudgetSet($visitor, 1.0);
check(raasChargeEntry('m-jupyter') === false, 'la entrada abierta sigue aunque el límite baje (no cobra otra vez)');
if ($redis !== '') check($ttl() > 0 && $ttl() <= 60, 'la reapertura con presupuesto agotado conserva la caducidad');
check(raasRead($visitor)['totalUsd'] === round($before + 0.50, 2), 'una sola entrada cobrada');

echo "raas budget: $count checks passed (" . ($redis !== '' ? 'Redis' : 'archivo') . ")\n";
