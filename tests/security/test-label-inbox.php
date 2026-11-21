<?php
// Buzón de etiquetas (label-inbox-lib.php, docs/LABEL_INBOX.md): cada etiqueta llega SOLO a la cuenta asignada, guardada cifrada.
// Sin almacén compartido prueba el modo de archivos locales; con CONSTANCIA_TEST_PG=postgres://… (BD desechable) prueba además PostgreSQL.
//   php tests/security/test-label-inbox.php
//   CONSTANCIA_TEST_PG=postgres://user@127.0.0.1:5432/db php tests/security/test-label-inbox.php
declare(strict_types=1);
$root = dirname(__DIR__, 2);
putenv('L8_DATA_ENCRYPTION_KEY=' . str_repeat('ab', 32));
putenv('HASHCOD_STATE_DATABASE_URL=off');
require_once $root . '/label-inbox-lib.php';
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $n++; }

$svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
function suite(string $mode, string $svg): void {
    $a = '11111111-1111-4111-8111-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $b = '22222222-2222-4222-8222-' . substr(bin2hex(random_bytes(6)), 0, 12);
    // entrada no válida
    check(labelInboxItemFromInput(['ref' => 'X', 'svg' => '<html><script>1</script></html>'])[0] === null, "$mode: rechaza lo que no es SVG");
    check(labelInboxItemFromInput(['ref' => '', 'svg' => $svg])[0] === null, "$mode: exige referencia");
    check(labelInboxItemFromInput(['ref' => 'X', 'svg' => '<svg>' . str_repeat('a', LABEL_INBOX_MAX_SVG) . '</svg>'])[0] === null, "$mode: límite de tamaño");
    [$item, $err] = labelInboxItemFromInput(['ref' => "HSC-1\x00", 'svg' => $svg, 'title' => 'Dilithium5', 'note' => 'nota']);
    check($item !== null && $err === '' && $item['ref'] === 'HSC-1' && labelInboxValidId($item['id']), "$mode: crea el ítem y limpia controles");
    // solo la cuenta asignada la recibe
    labelInboxDeliver($a, $item);
    check(count(labelInboxLoad($a)) === 1, "$mode: llega a la cuenta A");
    check(labelInboxLoad($b) === [], "$mode: la cuenta B no la ve");
    check(labelInboxFind(labelInboxLoad($b), $item['id']) === null, "$mode: B no puede pedir la imagen de A por id");
    $view = labelInboxView(labelInboxLoad($a)[0]);
    check(!isset($view['svg']) && $view['read'] === false && $view['title'] === 'Dilithium5', "$mode: la lista no lleva el SVG y sale sin leer");
    // guardado cifrado: el texto del SVG no aparece en claro
    $raw = $mode === 'pg' ? sharedKvGet(LABEL_INBOX_NS, $a) : (string)file_get_contents(labelInboxFile($a));
    check(is_string($raw) && str_starts_with($raw, 'l8e1:') && !str_contains($raw, 'viewBox') && !str_contains($raw, 'HSC-1'), "$mode: guardado cifrado");
    // la más nueva primero, leer, borrar
    [$item2] = labelInboxItemFromInput(['ref' => 'HSC-2', 'svg' => $svg]);
    labelInboxDeliver($a, $item2);
    check(labelInboxLoad($a)[0]['ref'] === 'HSC-2', "$mode: la más nueva primero");
    labelInboxMutate($a, function (array $items) use ($item) { foreach ($items as &$it) if ($it['id'] === $item['id']) $it['readAt'] = time(); unset($it); return $items; });
    check(labelInboxView(labelInboxFind(labelInboxLoad($a), $item['id']))['read'] === true, "$mode: marcar leída");
    labelInboxMutate($a, fn(array $items) => array_values(array_filter($items, fn($it) => $it['id'] !== $item2['id'])));
    check(count(labelInboxLoad($a)) === 1 && labelInboxLoad($a)[0]['id'] === $item['id'], "$mode: eliminar una");
    // tope de ítems
    for ($i = 0; $i < LABEL_INBOX_MAX_ITEMS + 5; $i++) { [$it] = labelInboxItemFromInput(['ref' => "R$i", 'svg' => $svg]); labelInboxDeliver($b, $it); }
    check(count(labelInboxLoad($b)) === LABEL_INBOX_MAX_ITEMS, "$mode: se guardan como mucho " . LABEL_INBOX_MAX_ITEMS);
    check(count(labelInboxLoad($a)) === 1, "$mode: llenar B no toca A");
    // uid no válido
    check(labelInboxLoad('../../etc/passwd') === [], "$mode: uid no válido no lee nada");
    $threw = false; try { labelInboxDeliver('../x', $item); } catch (InvalidArgumentException $e) { $threw = true; }
    check($threw, "$mode: uid no válido no escribe");
    // limpieza
    labelInboxMutate($a, fn() => []); labelInboxMutate($b, fn() => []);
    check(labelInboxLoad($a) === [] && labelInboxLoad($b) === [], "$mode: buzón vacío tras borrar todo");
    if ($mode === 'local') { @unlink(labelInboxFile($a)); @unlink(labelInboxFile($b)); }
}

suite('local', $svg);
$pg = getenv('CONSTANCIA_TEST_PG');
if (is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql')) {
    putenv('HASHCOD_STATE_DATABASE_URL=' . $pg);
    suite('pg', $svg);
    echo "OK: $n comprobaciones (archivos locales + PostgreSQL)\n";
} else {
    echo "OK: $n comprobaciones (archivos locales; define CONSTANCIA_TEST_PG para probar también PostgreSQL)\n";
}
