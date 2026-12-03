<?php
declare(strict_types=1);
// Deuda RaaS (raas-debt-lib.php, docs/RAAS_DEBT.md): cálculo, vencimiento en hora de RD, mínimo, pagos y ajustes, anulación,
// registros alterados de la bitácora que no se cobran, cobros anteriores a la política que no cuentan, y las rutas que el bloqueo corta.
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/raas-debt-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }
$at = fn(string $d, string $tz = 'UTC') => (new DateTimeImmutable($d, new DateTimeZone($tz)))->getTimestamp();
$uuid = fn() => sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));
check(!sharedKvEnabled(), 'la prueba usa los archivos (sin base de datos)');

// Registros firmados como los escribe la bitácora, con la fecha que se quiera.
function signed(array $rows): array {
    $prev = str_repeat('0', 64); $out = []; $seq = 0;
    foreach ($rows as [$t, $kind, $usd]) {
        $e = ['seq' => ++$seq, 't' => $t, 'kind' => $kind, 'label' => 'Abrió Algo', 'usd' => $usd, 'prev' => $prev];
        $e['hash'] = pjSign($e, $prev); $prev = $e['hash']; $out[] = $e;
    }
    return $out;
}

// 1) Qué se cobra: solo «raas», con HMAC correcto, desde la entrada en vigor
$entries = signed([[$at('2026-12-03 23:00'), 'raas', 50.0], [$at('2026-12-10 10:00'), 'raas', 3.5], [$at('2026-12-10 11:00'), 'visit', 0.0], [$at('2026-12-11 10:00'), 'raas', 2.0]]);
$entries[3]['usd'] = 0.01;   // alguien cambió el importe en la base de datos: el HMAC ya no cuadra
$charges = raasDebtChargesFrom($entries);
check($charges === [[$at('2026-12-10 10:00'), 3.5]], 'antes de la política no cuenta, una visita no es cobro y un registro alterado no se cobra');

// 2) Estados y fechas
$dec = [[$at('2026-12-10 10:00'), 3.5], [$at('2026-12-20 10:00'), 1.25]];
$s = raasDebtCompute($dec, [], $at('2026-12-28 12:00'));
check($s['state'] === 'clear' && $s['balanceUsd'] === 0.0 && $s['openUsd'] === 4.75, 'el mes en curso todavía no es deuda');
$s = raasDebtCompute($dec, [], $at('2027-01-01 00:00'));
check($s['state'] === 'due' && $s['balanceUsd'] === 4.75 && $s['debtMonth'] === '2026-12', 'al cerrar el mes, lo usado es deuda: no se descarga nada');
check($s['dueAt'] === $at('2027-01-15 23:59:59', 'America/Santo_Domingo'), 'vence el 15 a las 11:59:59 p. m. de RD');
check(raasDebtCompute($dec, [], $at('2027-01-15 23:59:59', 'America/Santo_Domingo'))['state'] === 'due', 'hasta el último segundo del 15 no se bloquea');
$b = raasDebtCompute($dec, [], $at('2027-01-16 00:00:00', 'America/Santo_Domingo'));
check($b['state'] === 'blocked' && $b['blockedAt'] === $at('2027-01-16 00:00:00', 'America/Santo_Domingo'), 'el 16 a medianoche de RD: bloqueada');
check($b['retentionEndsAt'] === $b['dueAt'] + 90 * 86400 && !$b['retentionOver'], 'retención de 90 días desde el bloqueo');
check(raasDebtCompute($dec, [], $b['retentionEndsAt'] + 1)['retentionOver'] === true, 'después de 90 días, la retención terminó');

// 3) Pagos, ajustes, crédito y anulados
$pay = fn(float $usd, array $extra = []) => ['id' => bin2hex(random_bytes(3)), 'usd' => $usd, 'kind' => 'pago', 'at' => 0] + $extra;
check(raasDebtCompute($dec, [$pay(4.75)], $at('2027-01-20'))['state'] === 'clear', 'pagado todo: al día y desbloqueada');
check(raasDebtCompute($dec, [$pay(4.0)], $at('2027-01-20'))['state'] === 'clear', 'queda US$0.75, menos del mínimo: pasa al mes siguiente');
$s = raasDebtCompute($dec, [$pay(10.0)], $at('2027-01-20'));
check($s['state'] === 'clear' && $s['creditUsd'] === 5.25, 'pagar de más deja crédito');
check(raasDebtCompute($dec, [$pay(4.75, ['voided' => ['at' => 1]])], $at('2027-01-20'))['state'] === 'blocked', 'un pago anulado no cuenta');
// lo que quedó pendiente se suma al mes siguiente: la deuda nace cuando lo acumulado llega al mínimo
$two = [[$at('2026-12-10'), 0.6], [$at('2027-01-10'), 0.6]];
$s = raasDebtCompute($two, [], $at('2027-02-02'));
check($s['debtMonth'] === '2027-01' && $s['state'] === 'due' && $s['dueAt'] === $at('2027-02-15 23:59:59', 'America/Santo_Domingo'), 'US$0.60 + US$0.60: la deuda nace en enero y vence el 15 de febrero');
check(raasDebtCompute($two, [], $at('2027-01-20'))['state'] === 'clear', 'US$0.60 de diciembre solo: no es deuda todavía');

// 4) Pagos guardados de verdad (archivo con bloqueo) y el estado de una cuenta real
$uid = $uuid();
$journal = pjFile('u:' . $uid);
try {
    pjAppend('u:' . $uid, 'raas', 'Abrió PdfCraft', 0.8);   // hoy (después de la entrada en vigor)
    $now = time();
    $st = raasDebtStatus($uid, $now);
    check($st !== null && $st['state'] === 'clear' && $st['openUsd'] === ($now >= RAAS_DEBT_FROM ? 0.8 : 0.0) && preg_match('/^HC-[0-9A-F]{8}$/', $st['ref']), 'cuenta real: lo de este mes (si ya rige la política), sin deuda; referencia HC-');
    $p = raasDebtAddPayment($uid, 12.5, 'pago', "Transferencia\nBHD 123", 'admin-test');
    check($p['note'] === 'Transferencia BHD 123' && $p['usd'] === 12.5, 'la nota se limpia de saltos de línea');
    raasDebtAddPayment($uid, 2.0, 'ajuste', 'Perdón de mora', 'admin-test');
    check(count(raasDebtPayments($uid)) === 2, 'los pagos quedan guardados');
    check(raasDebtVoidPayment($uid, $p['id'], 'admin-test') && !raasDebtVoidPayment($uid, $p['id'], 'admin-test'), 'se anula una sola vez');
    $kept = raasDebtPayments($uid);
    check(count($kept) === 2 && !empty($kept[0]['voided']), 'el anulado sigue en la lista, marcado');
    foreach ([[0, 'pago'], [100000.01, 'pago'], [5, 'regalo']] as [$usd, $kind]) {
        try { raasDebtAddPayment($uid, (float)$usd, $kind, '', 'x'); check(false, "rechaza $usd $kind"); } catch (InvalidArgumentException) { check(true, "rechaza $usd $kind"); }
    }
    try { raasDebtAddPayment('no-es-uuid', 5, 'pago', '', 'x'); check(false, 'cuenta no válida'); } catch (InvalidArgumentException) { check(true, 'cuenta no válida'); }
} finally { @unlink($journal); @unlink(raasDebtFile($uid)); raasDebtForget($uid); }

// 5) Las rutas que corta el bloqueo
foreach (['/api/hashcod-shared-storage', '/api/inbox', '/api/toolbook', '/hashcod-file-vault.php', '/hashcod-workspace/state', '/jupyter/lab/index.html', '/skills-editor', '/cloud-services/', '/api/hashcod-send'] as $p)
    check(raasDebtGatePath($p), "se corta $p");
foreach (['/', '/privacy', '/api/raas-debt', '/api/platform-auth', '/api/policy-consent', '/api/platform-journal', '/api/admin/raas-spend', '/api/admin-device/status', '/api/constancia/public/HC-2026-000001', '/api/files-cli', '/manual.pdf', '/assets/x.css'] as $p)
    check(!raasDebtGatePath($p), "pasa $p");

// 6) Lo que ve la persona: sin el correo, con el enlace de pago y la política
$pub = raasDebtPublic(raasDebtCompute($dec, [], $at('2027-01-20')) + ['ref' => 'HC-ABCD1234']);
check($pub['state'] === 'blocked' && str_starts_with($pub['payUrl'], 'https://wa.me/') && str_contains(urldecode($pub['payUrl']), 'US$4.75') && str_contains(urldecode($pub['payUrl']), 'HC-ABCD1234'), 'enlace de pago con monto y referencia');
check(!isset($pub['months']) && $pub['policyUrl'] === '/privacy#politica-raas', 'sin detalle interno; con la política');
check(raasDebtPublic(null) === ['ok' => true, 'account' => false, 'state' => 'clear'], 'sin cuenta: nada');

echo "raas debt: $count checks passed\n";
