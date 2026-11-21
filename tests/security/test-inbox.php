<?php
// Buzón (inbox-lib.php, docs/INBOX.md): cada envío llega SOLO a la cuenta elegida, guardado cifrado, con su tipo decidido por el servidor.
// Sin almacén compartido prueba el modo de archivos locales; con CONSTANCIA_TEST_PG=postgres://… (BD desechable) prueba además PostgreSQL.
//   php tests/security/test-inbox.php
//   CONSTANCIA_TEST_PG=postgres://user@127.0.0.1:5432/db php tests/security/test-inbox.php
declare(strict_types=1);
$root = dirname(__DIR__, 2);
putenv('L8_DATA_ENCRYPTION_KEY=' . str_repeat('ab', 32));
putenv('HASHCOD_STATE_DATABASE_URL=off');
require_once $root . '/inbox-lib.php';
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $n++; }
function send(string $name, string $bytes, array $extra = []): array { return inboxItemFromInput($extra + ['tool' => 'CipherLine', 'title' => 'Obra', 'file' => ['name' => $name, 'data' => base64_encode($bytes)]]); }
function rawIndex(string $mode, string $uid): ?string { return $mode === 'pg' ? sharedKvGet(INBOX_NS, $uid) : (is_file(inboxDir() . "/$uid.json") ? (string)file_get_contents(inboxDir() . "/$uid.json") : null); }
function rawContent(string $mode, string $uid, string $id): ?string { return $mode === 'pg' ? sharedKvGet(INBOX_NS, "$uid/$id") : (is_file(inboxDir($uid) . "/$id.bin") ? (string)file_get_contents(inboxDir($uid) . "/$id.bin") : null); }

function suite(string $mode): void {
    $a = '11111111-1111-4111-8111-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $b = '22222222-2222-4222-8222-' . substr(bin2hex(random_bytes(6)), 0, 12);
    // validación y tipos (el servidor decide el tipo por la extensión)
    check(send('x.svg', '<html><script>1</script></html>')[0] === null, "$mode: un .svg que no es SVG se rechaza");
    check(send('vacío.txt', '')[0] === null, "$mode: exige contenido");
    check(send('grande.bin', str_repeat('a', INBOX_MAX_FILE + 1))[0] === null, "$mode: tope de 6 MB");
    [$it] = send('../../etc/página.html', '<script>alert(1)</script>');
    check($it['name'] === 'página.html' && $it['mime'] === 'text/plain' && $it['preview'] === 'text', "$mode: nombre sin ruta y HTML tratado como texto");
    [$it] = send('reporte.pdf', '%PDF-1.4');
    check($it['mime'] === 'application/pdf' && $it['preview'] === 'none', "$mode: PDF solo se descarga");
    [$it] = send('raro.exe', 'MZ');
    check($it['mime'] === 'application/octet-stream' && $it['preview'] === 'none', "$mode: tipo desconocido = binario sin vista previa");
    // entrega: solo la cuenta elegida
    [$it, $bytes] = send('obra.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', ['note' => "nota\x00 limpia"]);
    check($it['note'] === 'nota  limpia' && inboxValidId($it['id']), "$mode: ítem válido y nota sin controles");
    inboxDeliver($a, $it, $bytes);
    check(count(inboxLoad($a)) === 1 && inboxLoad($b) === [], "$mode: llega solo a A");
    check(inboxGetContent($a, $it['id']) === $bytes, "$mode: A lee su archivo");
    check(inboxGetContent($b, $it['id']) === null, "$mode: B no puede leer el archivo de A con su id");
    check(!isset(inboxView(inboxLoad($a)[0])['data']) && inboxView(inboxLoad($a)[0])['read'] === false, "$mode: la lista no lleva contenido y sale sin leer");
    // cifrado en reposo (lista y contenido)
    $ri = rawIndex($mode, $a); $rc = rawContent($mode, $a, $it['id']);
    check(is_string($ri) && str_starts_with($ri, 'l8e1:') && !str_contains($ri, 'obra.svg'), "$mode: lista cifrada");
    check(is_string($rc) && str_starts_with($rc, 'l8e1:') && !str_contains($rc, 'viewBox'), "$mode: contenido cifrado");
    // leer y borrar (borrar quita también el contenido)
    [$it2, $b2] = send('datos.csv', "a,b\n1,2\n");
    inboxDeliver($a, $it2, $b2);
    check(inboxLoad($a)[0]['id'] === $it2['id'], "$mode: el más nuevo primero");
    inboxMutate($a, function (array $items) use ($it) { foreach ($items as &$x) if ($x['id'] === $it['id']) $x['readAt'] = time(); unset($x); return $items; });
    check(inboxView(inboxFind(inboxLoad($a), $it['id']))['read'] === true, "$mode: marcar leído");
    inboxMutate($a, fn(array $items) => array_values(array_filter($items, fn($x) => $x['id'] !== $it2['id'])));
    check(count(inboxLoad($a)) === 1 && inboxGetContent($a, $it2['id']) === null && rawContent($mode, $a, $it2['id']) === null, "$mode: borrar quita el envío y su archivo");
    // tope de envíos: salen los más antiguos con su contenido
    $first = null;
    for ($i = 0; $i < INBOX_MAX_ITEMS + 3; $i++) { [$x, $xb] = send("r$i.txt", "r$i"); if ($i === 0) $first = $x['id']; inboxDeliver($b, $x, $xb); }
    check(count(inboxLoad($b)) === INBOX_MAX_ITEMS, "$mode: como mucho " . INBOX_MAX_ITEMS . " envíos");
    check(inboxGetContent($b, $first) === null, "$mode: el más antiguo sale con su archivo");
    check(count(inboxLoad($a)) === 1, "$mode: llenar B no toca A");
    // uid no válido
    check(inboxLoad('../../etc/passwd') === [], "$mode: uid no válido no lee nada");
    $threw = false; try { inboxDeliver('../x', $it, $bytes); } catch (InvalidArgumentException $e) { $threw = true; }
    check($threw, "$mode: uid no válido no escribe");
    // migración del buzón de etiquetas anterior (SVG dentro del índice)
    $c = '33333333-3333-4333-8333-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $legacy = secretsEncrypt(json_encode(['v' => 1, 'items' => [['id' => 'lbx_' . str_repeat('a', 20), 'ref' => 'HSC-OLD', 'title' => 'Vieja', 'svg' => '<svg xmlns="http://www.w3.org/2000/svg"/>', 'sentAt' => 100, 'readAt' => 0]]]));
    if ($mode === 'pg') sharedKvPut(INBOX_LEGACY_NS, $c, $legacy); else { @mkdir(__DIR__ . '/../../data_storage/label_inbox', 0700, true); file_put_contents(__DIR__ . "/../../data_storage/label_inbox/$c.json", $legacy); }
    $mig = inboxLoad($c);
    check(count($mig) === 1 && $mig[0]['kind'] === 'label' && $mig[0]['name'] === 'etiqueta-HSC-OLD.svg' && $mig[0]['tool'] === 'Etiquetas', "$mode: migra las etiquetas anteriores");
    check(inboxGetContent($c, 'lbx_' . str_repeat('a', 20)) === '<svg xmlns="http://www.w3.org/2000/svg"/>', "$mode: la etiqueta migrada conserva su SVG");
    check(($mode === 'pg' ? sharedKvGet(INBOX_LEGACY_NS, $c) : (is_file(__DIR__ . "/../../data_storage/label_inbox/$c.json") ? 'x' : null)) === null, "$mode: el buzón anterior se borra tras migrar");
    check(count(inboxLoad($c)) === 1, "$mode: migrar dos veces no duplica");
    // limpieza
    foreach ([$a, $b, $c] as $u) inboxMutate($u, fn() => []);
    check(inboxLoad($a) === [] && inboxLoad($b) === [] && inboxLoad($c) === [], "$mode: buzones vacíos tras borrar todo");
    if ($mode === 'local') foreach ([$a, $b, $c] as $u) { @unlink(inboxDir() . "/$u.json"); @rmdir(inboxDir($u)); }
}

suite('local');
$pg = getenv('CONSTANCIA_TEST_PG');
if (is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql')) {
    putenv('HASHCOD_STATE_DATABASE_URL=' . $pg);
    suite('pg');
    echo "OK: $n comprobaciones (archivos locales + PostgreSQL)\n";
} else {
    echo "OK: $n comprobaciones (archivos locales; define CONSTANCIA_TEST_PG para probar también PostgreSQL)\n";
}
