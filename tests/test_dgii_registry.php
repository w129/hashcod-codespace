<?php
declare(strict_types=1);
// Listado oficial de la DGII (dgii-registry-lib.php): lectura del formato del TXT y, si hay PostgreSQL
// (HASHCOD_STATE_DATABASE_URL), carga, consulta, rechazo de un archivo inválido y recarga. Uso: php tests/test_dgii_registry.php
require __DIR__ . '/../dgii-registry-lib.php';

$fail = 0;
$check = function (bool $ok, string $label) use (&$fail): void { echo ($ok ? 'PASS ' : 'FAIL ') . $label . "\n"; if (!$ok) $fail++; };

$line = mb_convert_encoding("00112345673|ANA MARÍA PEÑA DÍAZ| |SERVICIOS| | | | |01/01/2000|ACTIVO|NORMAL\r\n", 'Windows-1252', 'UTF-8');
$check(dgiiRegParseLine($line) === ['00112345673', 'Ana M. P. D.', 'ACTIVO'], 'línea de persona en Windows-1252: cédula, nombre enmascarado y estado');
$check(dgiiRegParseLine("101000013|EMPRESA SRL|E| | | | | |01/01/2000|ACTIVO|NORMAL") === null, 'los RNC de empresa (9 dígitos) no se guardan');
$check(dgiiRegParseLine("00112345678|PERSONA ANTIGUA| | | | | | |01/01/1990|DADO DE BAJA|NORMAL")[2] === 'DADO DE BAJA', 'estado de varias palabras');
$check(dgiiRegParseLine('cabecera sin separadores') === null, 'ignora líneas sin el formato');

if (!sharedKvEnabled()) { echo "SKIP carga en PostgreSQL (HASHCOD_STATE_DATABASE_URL no está definido)\n"; }
else {
    $dir = sys_get_temp_dir() . '/dgii-test-' . bin2hex(random_bytes(4));
    mkdir($dir);
    $rows = "00112345673|ANA MARIA PENA| | | | | | |01/01/2000|ACTIVO|NORMAL\n";
    for ($i = 0; $i < 1500; $i++) $rows .= sprintf("%011d|PERSONA %d APELLIDO| | | | | | |01/01/2000|ACTIVO|NORMAL\n", 20000000000 + $i, $i);
    $zip = new ZipArchive(); $zip->open("$dir/DGII_RNC.zip", ZipArchive::CREATE); $zip->addFromString('DGII_RNC.TXT', $rows); $zip->close();
    file_put_contents("$dir/malo.txt", "no|es\nel|listado\n");
    $meta = dgiiRegImport("$dir/DGII_RNC.zip", 'DGII_RNC.zip');
    $check($meta['cedulas'] === 1501, 'carga el .zip (1501 cédulas)');
    $check(dgiiRegLookup('00112345673') === ['status' => 'found', 'name' => 'Ana M. P.', 'state' => 'ACTIVO', 'source' => 'listado'], 'consulta una cédula inscrita');
    $check(dgiiRegLookup('00100000009')['status'] === 'not_found', 'una cédula ausente: no inscrita');
    try { dgiiRegImport("$dir/malo.txt", 'malo.txt'); $check(false, 'rechaza un archivo inválido'); }
    catch (RuntimeException) { $check(dgiiRegLookup('00112345673')['status'] === 'found', 'un archivo inválido se rechaza y el listado anterior sigue'); }
    $check(cedulaVerify('00112345673')['dgii']['source'] === 'listado', 'la verificación del Pro usa el listado cargado');
    array_map('unlink', glob("$dir/*")); rmdir($dir);
}
if ($fail) { fwrite(STDERR, "$fail comprobaciones fallaron\n"); exit(1); }
echo "Listado DGII correcto.\n";
