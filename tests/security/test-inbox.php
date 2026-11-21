<?php
// Buzón (inbox-lib.php, docs/INBOX.md): cada envío llega SOLO a la cuenta elegida, cifrado, por trozos y sin tamaño máximo.
// Sin almacén compartido prueba el modo de archivos locales; con CONSTANCIA_TEST_PG=postgres://… (BD desechable) prueba además PostgreSQL.
//   php tests/security/test-inbox.php
//   CONSTANCIA_TEST_PG=postgres://user@127.0.0.1:5432/db php tests/security/test-inbox.php
declare(strict_types=1);
$root = dirname(__DIR__, 2);
putenv('L8_DATA_ENCRYPTION_KEY=' . str_repeat('ab', 32));
putenv('HASHCOD_STATE_DATABASE_URL=off');
putenv('INBOX_STORAGE=db');   // las dos primeras variantes guardan los archivos en la base de datos; la tercera, en Supabase Storage (simulado)
require_once $root . '/inbox-lib.php';
$n = 0;
function check($ok, string $name): void { global $n; if (!$ok) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $n++; }

/** Envío completo como lo hace OpencriptG: comenzar → trozos de INBOX_CHUNK → terminar. Devuelve [ítem, error]. */
function send(string $uid, string $name, string $bytes, array $extra = []): array {
    [$up, $item, $err] = inboxUploadBegin($uid, $extra + ['tool' => 'CipherLine', 'title' => 'Obra', 'name' => $name, 'size' => strlen($bytes)]);
    if ($item === null) return [null, $err];
    foreach (str_split($bytes, INBOX_CHUNK) as $i => $part) { $e = inboxUploadChunk($up, $i, $part); if ($e !== '') return [null, $e]; }
    [, $done, $err] = inboxUploadFinish($up);
    return [$done, $err];
}
function rawIndex(string $mode, string $uid): ?string { return $mode === 'pg' ? sharedKvGet(INBOX_NS, $uid) : (is_file(inboxDir() . "/$uid.json") ? (string)file_get_contents(inboxDir() . "/$uid.json") : null); }
function rawChunk(string $mode, string $uid, string $id, int $i): ?string { return $mode === 'pg' ? sharedKvGet(INBOX_NS, "$uid/$id/$i") : (is_file(inboxDir($uid) . "/$id/$i.bin") ? (string)file_get_contents(inboxDir($uid) . "/$id/$i.bin") : null); }

function suite(string $mode): void {
    $a = '11111111-1111-4111-8111-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $b = '22222222-2222-4222-8222-' . substr(bin2hex(random_bytes(6)), 0, 12);
    // validación y tipos (el servidor decide el tipo por la extensión)
    check(send($a, 'x.svg', '<html><script>1</script></html>')[0] === null, "$mode: un .svg que no es SVG se rechaza");
    check(inboxUploadBegin($a, ['name' => 'vacío.txt', 'size' => 0])[1] === null, "$mode: exige contenido");
    [$it] = send($a, '../../etc/página.html', '<script>alert(1)</script>');
    check($it['name'] === 'página.html' && $it['mime'] === 'text/plain' && $it['preview'] === 'text', "$mode: nombre sin ruta y HTML tratado como texto");
    [$it] = send($a, 'raro.exe', 'MZ');
    check($it['mime'] === 'application/octet-stream' && $it['preview'] === 'none', "$mode: tipo desconocido = binario sin vista previa");
    inboxMutate($a, fn() => []);
    // archivo grande: varios trozos, sin tope de tamaño
    $big = random_bytes(2 * INBOX_CHUNK + 123457);
    [$it, $err] = send($a, 'grande.bin', $big, ['note' => "nota\x00 limpia"]);
    check($it !== null && $err === '' && $it['chunks'] === 3 && $it['size'] === strlen($big), "$mode: archivo de " . round(strlen($big) / 1048576, 1) . " MB en 3 trozos");
    check($it['note'] === 'nota  limpia', "$mode: nota sin controles");
    check(count(inboxLoad($a)) === 1 && inboxLoad($b) === [], "$mode: llega solo a A");
    check(inboxGetContent($a, inboxLoad($a)[0]) === $big, "$mode: A recupera el archivo entero byte a byte");
    $peak = 0; $got = 0;
    inboxStream($a, $it, function (string $c) use (&$peak, &$got) { $peak = max($peak, strlen($c)); $got += strlen($c); });
    check($got === strlen($big) && $peak <= INBOX_CHUNK, "$mode: la descarga sale en trozos de 4 MB como mucho");
    $head = ''; inboxStream($a, $it, function (string $c) use (&$head) { $head .= $c; }, 1000);
    check($head === substr($big, 0, 1000), "$mode: la vista previa puede cortar a un número de bytes");
    check(inboxGetContent($b, $it) === null, "$mode: B no puede leer el archivo de A con su id");
    // cifrado en reposo (lista y trozos)
    $ri = rawIndex($mode, $a); $rc = rawChunk($mode, $a, $it['id'], 1);
    check(is_string($ri) && str_starts_with($ri, 'l8e1:') && !str_contains($ri, 'grande.bin'), "$mode: lista cifrada");
    check(is_string($rc) && str_starts_with($rc, 'l8e1:'), "$mode: trozos cifrados");
    if ($mode === 'pg') check(sharedKvRun(fn(PDO $p) => $p->query("SELECT count(*) FROM hc_kv WHERE ns='inbox' AND k LIKE '$a/{$it['id']}/%' AND expires_at IS NOT NULL")->fetchColumn()) == 0, "$mode: los trozos de un envío terminado no caducan");
    // reglas de la subida
    [$up] = inboxUploadBegin($a, ['name' => 'x.txt', 'size' => 10]);
    check(inboxUploadChunk($up, 1, 'abc') !== '', "$mode: trozo fuera de orden rechazado");
    check(inboxUploadChunk($up, 0, str_repeat('a', 11)) !== '', "$mode: más bytes de los anunciados rechazado");
    check(inboxUploadChunk($up, 0, 'abcde') === '' && inboxUploadFinish($up)[1] === null, "$mode: no se termina si faltan partes");
    check(inboxUploadChunk('up_' . str_repeat('0', 32), 0, 'a') !== '' && inboxUploadChunk('../x', 0, 'a') !== '', "$mode: subida inexistente rechazada");
    check(count(inboxLoad($a)) === 1, "$mode: una subida sin terminar no aparece en el buzón");
    $big2 = str_repeat('z', INBOX_CHUNK + 1);
    [$up2] = inboxUploadBegin($a, ['name' => 'y.bin', 'size' => strlen($big2)]);
    check(inboxUploadChunk($up2, 0, $big2) !== '', "$mode: trozo de más de 4 MB rechazado");
    if ($mode === 'pg') {
        [$up3, $i3] = inboxUploadBegin($a, ['name' => 'abandonado.txt', 'size' => 20]);
        inboxUploadChunk($up3, 0, 'abc');
        check(sharedKvRun(fn(PDO $p) => $p->query("SELECT count(*) FROM hc_kv WHERE ns='inbox' AND k = '$a/{$i3['id']}/0' AND expires_at IS NOT NULL")->fetchColumn()) == 1, "$mode: los trozos de una subida abandonada caducan solos");
    }
    // sin topes: nada sale solo
    for ($i = 0; $i < 105; $i++) send($b, "r$i.txt", "r$i");
    check(count(inboxLoad($b)) === 105, "$mode: 105 envíos, ninguno se borra solo");
    check(inboxGetContent($b, inboxLoad($b)[104]) === 'r0', "$mode: el más antiguo sigue ahí con su archivo");
    // leer y borrar (borrar quita todos sus trozos)
    inboxMutate($a, function (array $items) { foreach ($items as &$x) $x['readAt'] = time(); unset($x); return $items; });
    check(inboxView(inboxLoad($a)[0])['read'] === true, "$mode: marcar leído");
    inboxMutate($a, fn(array $items) => array_values(array_filter($items, fn($x) => $x['id'] !== $it['id'])));
    check(inboxLoad($a) === [] && rawChunk($mode, $a, $it['id'], 0) === null && rawChunk($mode, $a, $it['id'], 2) === null, "$mode: borrar quita el envío y todos sus trozos");
    // envíos del primer buzón general (un solo valor por archivo) se siguen leyendo
    $old = ['id' => 'ibx_' . str_repeat('c', 20), 'kind' => 'file', 'tool' => 'Documentos', 'title' => 'viejo', 'name' => 'viejo.md', 'mime' => 'text/markdown', 'preview' => 'text', 'size' => 5, 'sentAt' => 50, 'readAt' => 0];
    if ($mode === 'pg') sharedKvPut(INBOX_NS, "$a/{$old['id']}", inboxSeal('hola!')); else file_put_contents(inboxDir($a) . "/{$old['id']}.bin", inboxSeal('hola!'));
    inboxMutate($a, fn(array $items) => [$old]);
    check(inboxGetContent($a, inboxLoad($a)[0]) === 'hola!', "$mode: los envíos del formato anterior se siguen leyendo");
    // uid no válido
    check(inboxLoad('../../etc/passwd') === [], "$mode: uid no válido no lee nada");
    check(inboxUploadBegin('../x', ['name' => 'a.txt', 'size' => 1])[1] === null, "$mode: uid no válido no escribe");
    // migración del buzón de etiquetas anterior (SVG dentro del índice)
    $c = '33333333-3333-4333-8333-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $legacy = secretsEncrypt(json_encode(['v' => 1, 'items' => [['id' => 'lbx_' . str_repeat('a', 20), 'ref' => 'HSC-OLD', 'title' => 'Vieja', 'svg' => '<svg xmlns="http://www.w3.org/2000/svg"/>', 'sentAt' => 100, 'readAt' => 0]]]));
    if ($mode === 'pg') sharedKvPut(INBOX_LEGACY_NS, $c, $legacy); else { @mkdir(__DIR__ . '/../../data_storage/label_inbox', 0700, true); file_put_contents(__DIR__ . "/../../data_storage/label_inbox/$c.json", $legacy); }
    $mig = inboxLoad($c);
    check(count($mig) === 1 && $mig[0]['kind'] === 'label' && $mig[0]['name'] === 'etiqueta-HSC-OLD.svg' && $mig[0]['tool'] === 'Etiquetas', "$mode: migra las etiquetas anteriores");
    check(inboxGetContent($c, $mig[0]) === '<svg xmlns="http://www.w3.org/2000/svg"/>', "$mode: la etiqueta migrada conserva su SVG");
    check(count(inboxLoad($c)) === 1, "$mode: migrar dos veces no duplica");
    // limpieza
    foreach ([$a, $b, $c] as $u) inboxMutate($u, fn() => []);
    check(inboxLoad($a) === [] && inboxLoad($b) === [] && inboxLoad($c) === [], "$mode: buzones vacíos tras borrar todo");
    if ($mode === 'local') {
        foreach ([$a, $b, $c] as $u) { @unlink(inboxDir() . "/$u.json"); foreach (glob(inboxDir($u) . '/*/*') ?: [] as $f) @unlink($f); foreach (glob(inboxDir($u) . '/*/.pending') ?: [] as $f) @unlink($f); foreach (glob(inboxDir($u) . '/*', GLOB_ONLYDIR) ?: [] as $d) @rmdir($d); @rmdir(inboxDir($u)); }
        foreach (glob(inboxDir('_up') . '/*.json') ?: [] as $f) @unlink($f); @rmdir(inboxDir('_up')); @rmdir(inboxDir()); @rmdir(__DIR__ . '/../../data_storage/label_inbox');
    }
}

/** Archivos en Supabase Storage (servidor simulado): fuera de la base de datos, cifrados, borrables y sin restos de subidas abandonadas. */
function suiteSupabase(string $mode, int $port): void {
    $fake = fn() => json_decode((string)file_get_contents("http://127.0.0.1:$port/__dump", false, stream_context_create(['http' => ['header' => "apikey: service-test\r\nAuthorization: Bearer service-test\r\n"]])), true);
    $a = '44444444-4444-4444-8444-' . substr(bin2hex(random_bytes(6)), 0, 12);
    $b = '55555555-5555-4555-8555-' . substr(bin2hex(random_bytes(6)), 0, 12);
    putenv('INBOX_STORAGE=db'); inboxSb(true);
    [$old] = send($a, 'antiguo.txt', 'en la base de datos');                       // envío previo, guardado en la base de datos
    putenv('INBOX_STORAGE'); putenv("HASHCOD_AUTH_SUPABASE_URL=http://127.0.0.1:$port"); putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY=service-test'); inboxSb(true);
    check(inboxSb() !== null && inboxSb()['bucket'] === 'hashcod-inbox', "sb/$mode: usa Supabase Storage con las credenciales del proyecto de cuentas");
    $big = random_bytes(2 * INBOX_CHUNK + 777);
    [$it, $err] = send($a, 'grande.bin', $big);
    check($it !== null && $it['store'] === 'supabase' && $it['chunks'] === 3, "sb/$mode: envío grande en 3 trozos a Supabase ($err)");
    $d = $fake(); $mine = array_values(array_filter($d['objects'], fn($o) => str_starts_with($o['k'], "hashcod-inbox/$a/{$it['id']}/")));
    check(in_array('hashcod-inbox', $d['buckets'], true), "sb/$mode: bucket privado creado");
    check(count($mine) === 3 && count(array_filter($mine, fn($o) => $o['head'] === 'l8e1:')) === 3, "sb/$mode: los 3 trozos están en Supabase, cifrados");
    if ($mode === 'pg') check(sharedKvRun(fn(PDO $p) => $p->query("SELECT count(*) FROM hc_kv WHERE ns='inbox' AND k LIKE '$a/{$it['id']}/%'")->fetchColumn()) == 0, "sb/$mode: el archivo no ocupa la base de datos");
    else check(!is_dir(inboxDir($a) . '/' . $it['id']), "sb/$mode: el archivo no ocupa el disco local");
    check(inboxGetContent($a, inboxLoad($a)[0]) === $big, "sb/$mode: la cuenta recupera el archivo byte a byte");
    check(inboxGetContent($b, $it) === null, "sb/$mode: otra cuenta no puede leerlo");
    check(inboxGetContent($a, inboxFind(inboxLoad($a), $old['id'])) === 'en la base de datos', "sb/$mode: los envíos guardados antes en la base de datos se siguen leyendo");
    inboxMutate($a, fn(array $items) => array_values(array_filter($items, fn($x) => $x['id'] !== $it['id'])));
    check(count(array_filter($fake()['objects'], fn($o) => str_starts_with($o['k'], "hashcod-inbox/$a/{$it['id']}/"))) === 0, "sb/$mode: borrar el envío borra sus trozos en Supabase");
    // subida abandonada: sus trozos se borran pasado un día
    [$up, $ab] = inboxUploadBegin($a, ['name' => 'abandonado.bin', 'size' => 100]);
    inboxUploadChunk($up, 0, str_repeat('x', 40));
    check(count(array_filter($fake()['objects'], fn($o) => str_starts_with($o['k'], "hashcod-inbox/$a/{$ab['id']}/"))) === 1, "sb/$mode: la subida a medias deja su trozo");
    inboxPendSet($ab['id'], ['uid' => $a, 'at' => time() - 2 * INBOX_PENDING_TTL]);
    inboxSweepPending();
    check(count(array_filter($fake()['objects'], fn($o) => str_starts_with($o['k'], "hashcod-inbox/$a/{$ab['id']}/"))) === 0, "sb/$mode: los trozos de una subida abandonada se borran");
    [$it2] = send($a, 'reciente.txt', 'hola');
    inboxSweepPending();
    check(inboxGetContent($a, inboxFind(inboxLoad($a), $it2['id'])) === 'hola', "sb/$mode: la limpieza no toca envíos terminados");
    // Supabase caído al comenzar: el envío se guarda en la base de datos en vez de fallar
    putenv('HASHCOD_AUTH_SUPABASE_URL=http://127.0.0.1:9'); inboxSb(true);
    [$it3, $e3] = send($a, 'sin-supabase.txt', 'respaldo');
    check($it3 !== null && $it3['store'] === 'kv' && inboxGetContent($a, inboxFind(inboxLoad($a), $it3['id'])) === 'respaldo', "sb/$mode: con Supabase caído el envío va a la base de datos ($e3)");
    inboxMutate($a, fn() => []);
    putenv('HASHCOD_AUTH_SUPABASE_URL'); putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY'); putenv('INBOX_STORAGE=db'); inboxSb(true);
    if ($mode === 'local') { @unlink(inboxDir() . "/$a.json"); foreach (glob(inboxDir($a) . '/*', GLOB_ONLYDIR) ?: [] as $dd) { foreach (glob("$dd/*") ?: [] as $f) @unlink($f); @rmdir($dd); } foreach (glob(inboxDir($a) . '/*') ?: [] as $f) @unlink($f); @rmdir(inboxDir($a)); foreach (glob(inboxDir('_up') . '/*') ?: [] as $f) @unlink($f); @rmdir(inboxDir('_up')); foreach (glob(inboxDir('_pend') . '/*') ?: [] as $f) @unlink($f); @rmdir(inboxDir('_pend')); @rmdir(inboxDir()); }
}

suite('local');
$pg = getenv('CONSTANCIA_TEST_PG');
$hasPg = is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql');
if ($hasPg) { putenv('HASHCOD_STATE_DATABASE_URL=' . $pg); suite('pg'); }
// Supabase Storage simulado (necesita node)
$port = 54400 + random_int(0, 500);
$proc = trim((string)shell_exec('command -v node')) !== '' ? proc_open(['node', $root . '/tests/fixtures/supabase-storage-fake.js', (string)$port, 'service-test'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes) : false;
if (is_resource($proc)) {
    for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);
    try { suiteSupabase($hasPg ? 'pg' : 'local', $port); } finally { proc_terminate($proc); }
}
echo "OK: $n comprobaciones (archivos locales" . ($hasPg ? ' + PostgreSQL' : '; define CONSTANCIA_TEST_PG para probar también PostgreSQL') . (is_resource($proc) ? ' + Supabase Storage simulado' : '; sin node no se prueba Supabase') . ")\n";
