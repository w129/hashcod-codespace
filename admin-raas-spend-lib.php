<?php
declare(strict_types=1);
/**
 * Gasto RaaS por cuenta para el administrador (docs/ADMIN_RAAS_SPEND.md, vista «Gasto RaaS» del panel).
 *
 * Sale de la bitácora (platform-journal-lib.php), no de los contadores RaaS: los contadores solo guardan 3 meses
 * (RAAS_MONTHS_KEPT) y la bitácora es permanente y solo de añadir, así que aquí está TODO lo que cada cuenta gastó, mes a mes,
 * desde su primer cobro, sin recortar meses anteriores. Cada registro «raas» es una herramienta abierta con su precio.
 * Meses en UTC, como el cierre de mes del cobro (raasCurrentMonth()).
 * Con la base de datos compartida, una sola consulta lee los cobros de todas las cuentas, incluidas las que ya se borraron
 * (salen como «Cuenta eliminada»: su gasto no desaparece). Sin ella (archivo por dueño), se lee la bitácora de cada cuenta.
 */
require_once __DIR__ . '/platform-journal-lib.php';
require_once __DIR__ . '/raas-debt-lib.php';

const ADMIN_RAAS_SPEND_MAX_ROWS = 500000;

/** Los cobros «raas» de todas las cuentas: [ownerUid => [registros]]. Null si la base de datos no responde. */
function adminRaasSpendEntries(array $accountIds): ?array {
    $out = [];
    if (sharedKvEnabled()) {
        try {
            $rows = sharedKvRun(function (PDO $pdo) {
                // los registros se guardan con json_encode: «"kind":"raas"» es literal; la comprobación de abajo lo confirma
                $st = $pdo->prepare("SELECT k, v FROM hc_kv WHERE ns = ? AND k LIKE 'e:u:%' AND v LIKE '%\"kind\":\"raas\"%' ORDER BY k LIMIT " . ADMIN_RAAS_SPEND_MAX_ROWS);
                $st->execute([PJ_NS]);
                return $st->fetchAll(PDO::FETCH_NUM);
            });
        } catch (RuntimeException $e) { return null; }
        foreach ($rows as [$k, $v]) {
            if (preg_match('/^e:u:([0-9a-f-]{36}):\d+$/D', (string)$k, $m) !== 1) continue;
            $e = json_decode((string)$v, true);
            if (is_array($e) && ($e['kind'] ?? '') === 'raas') $out[$m[1]][] = $e;
        }
        return $out;
    }
    foreach ($accountIds as $id) {
        $entries = pjEntries('u:' . strtolower((string)$id))['entries'] ?? [];
        $raas = array_values(array_filter($entries, fn($e) => ($e['kind'] ?? '') === 'raas'));
        if ($raas) $out[strtolower((string)$id)] = $raas;
    }
    return $out;
}

/** Pagos y ajustes RaaS registrados de todas las cuentas: [uid => [pagos]] (raas-debt-lib.php). Null si la base de datos no responde. */
function adminRaasDebtPayments(array $accountIds): ?array {
    $out = [];
    if (sharedKvEnabled()) {
        try {
            $rows = sharedKvRun(function (PDO $pdo) {
                $st = $pdo->prepare("SELECT k, v FROM hc_kv WHERE ns = ? AND k LIKE 'pay:u:%'");
                $st->execute([RAAS_DEBT_NS]);
                return $st->fetchAll(PDO::FETCH_NUM);
            });
        } catch (Throwable $e) { return null; }
        foreach ($rows as [$k, $v]) {
            if (preg_match('/^pay:u:([0-9a-f-]{36})$/D', (string)$k, $m) !== 1) continue;
            $d = json_decode((string)$v, true);
            if (is_array($d['list'] ?? null)) $out[$m[1]] = array_values(array_filter($d['list'], 'is_array'));
        }
        return $out;
    }
    foreach ($accountIds as $id) { $list = raasDebtPayments((string)$id); if ($list) $out[strtolower((string)$id)] = $list; }
    return $out;
}

/**
 * Pura: cuentas (adminAccountsList) + cobros por cuenta → filas con el total de siempre, el mes en curso y cada mes con sus
 * herramientas. Las cuentas que gastaron van primero (más gasto antes); las que nunca gastaron también salen, con US$0.00.
 */
function adminRaasSpendReport(array $accounts, array $entriesByUid, int $now, array $paymentsByUid = []): array {
    $current = gmdate('Y-m', $now);
    $known = [];
    foreach ($accounts as $a) $known[strtolower((string)$a['id'])] = $a;
    foreach (array_keys($entriesByUid) as $uid) $known[$uid] ??= ['id' => $uid, 'email' => '', 'pro' => null, 'deleted' => true];
    $rows = []; $platform = []; $total = 0.0; $uses = 0;
    foreach ($known as $uid => $a) {
        $months = [];
        $first = null; $last = null;
        foreach ($entriesByUid[$uid] ?? [] as $e) {
            $t = (int)($e['t'] ?? 0); $usd = round((float)($e['usd'] ?? 0), 2);
            $month = gmdate('Y-m', $t);
            $label = (string)($e['label'] ?? '');
            // «Abrió X» / «Usó X» / «Entró a X» → X; cada certificado PSOT lleva su número: se agrupan como uno
            $tool = str_starts_with($label, 'Certificado PSOT') ? 'Certificado PSOT' : (preg_replace('/^(?:Abrió|Usó|Entró a) /u', '', $label) ?: $label);
            $months[$month] ??= ['month' => $month, 'usd' => 0.0, 'uses' => 0, 'tools' => []];
            $months[$month]['usd'] += $usd; $months[$month]['uses']++;
            $months[$month]['tools'][$tool] ??= ['tool' => $tool, 'uses' => 0, 'usd' => 0.0];
            $months[$month]['tools'][$tool]['uses']++; $months[$month]['tools'][$tool]['usd'] += $usd;
            $platform[$month] ??= ['month' => $month, 'usd' => 0.0, 'uses' => 0, 'accounts' => []];
            $platform[$month]['usd'] += $usd; $platform[$month]['uses']++; $platform[$month]['accounts'][$uid] = true;
            $first = $first === null ? $t : min($first, $t); $last = $last === null ? $t : max($last, $t);
        }
        krsort($months);
        $months = array_values(array_map(function ($m) {
            $tools = array_values(array_map(fn($x) => ['tool' => $x['tool'], 'uses' => $x['uses'], 'usd' => round($x['usd'], 2)], $m['tools']));
            usort($tools, fn($a, $b) => [$b['usd'], $b['uses']] <=> [$a['usd'], $a['uses']]);
            return ['month' => $m['month'], 'usd' => round($m['usd'], 2), 'uses' => $m['uses'], 'tools' => $tools];
        }, $months));
        $accTotal = round(array_sum(array_column($months, 'usd')), 2);
        $accUses = array_sum(array_column($months, 'uses'));
        $total += $accTotal; $uses += $accUses;
        // saldo según la Política RaaS (raas-debt-lib.php): cobros firmados desde su entrada en vigor menos pagos y ajustes
        $debt = raasDebtCompute(raasDebtChargesFrom($entriesByUid[$uid] ?? []), $paymentsByUid[$uid] ?? [], $now);
        unset($debt['months']);
        $debt['ref'] = raasDebtRef((string)$uid);
        $debt['payments'] = array_values(array_map(fn($p) => ['id' => (string)($p['id'] ?? ''), 'usd' => round((float)($p['usd'] ?? 0), 2), 'kind' => (string)($p['kind'] ?? 'pago'),
            'note' => (string)($p['note'] ?? ''), 'at' => (int)($p['at'] ?? 0), 'voided' => !empty($p['voided'])], array_reverse($paymentsByUid[$uid] ?? [])));
        $rows[] = ['id' => $uid, 'email' => (string)($a['email'] ?? ''), 'pro' => $a['pro'] ?? null, 'deleted' => !empty($a['deleted']), 'debt' => $debt,
            'totalUsd' => $accTotal, 'uses' => $accUses, 'monthUsd' => round((float)(array_values(array_filter($months, fn($m) => $m['month'] === $current))[0]['usd'] ?? 0), 2),
            'firstAt' => $first, 'lastAt' => $last, 'months' => $months];
    }
    usort($rows, fn($a, $b) => [$b['totalUsd'], $b['lastAt'] ?? 0, $a['email']] <=> [$a['totalUsd'], $a['lastAt'] ?? 0, $b['email']]);
    krsort($platform);
    $platform = array_values(array_map(fn($m) => ['month' => $m['month'], 'usd' => round($m['usd'], 2), 'uses' => $m['uses'], 'accounts' => count($m['accounts'])], $platform));
    return ['ok' => true, 'month' => $current, 'totalUsd' => round($total, 2), 'uses' => $uses,
        'monthUsd' => round((float)(array_values(array_filter($platform, fn($m) => $m['month'] === $current))[0]['usd'] ?? 0), 2),
        'spenders' => count(array_filter($rows, fn($r) => $r['uses'] > 0)), 'months' => $platform, 'accounts' => $rows,
        'debt' => ['owedUsd' => round(array_sum(array_map(fn($r) => $r['debt']['state'] === 'clear' ? 0 : $r['debt']['balanceUsd'], $rows)), 2),
            'due' => count(array_filter($rows, fn($r) => $r['debt']['state'] === 'due')), 'blocked' => count(array_filter($rows, fn($r) => $r['debt']['state'] === 'blocked')),
            'retentionOver' => count(array_filter($rows, fn($r) => !empty($r['debt']['retentionOver']))), 'from' => RAAS_DEBT_FROM, 'minUsd' => RAAS_DEBT_MIN, 'dueDay' => RAAS_DEBT_DUE_DAY, 'retentionDays' => RAAS_DEBT_RETENTION_DAYS]];
}

/** GET /api/admin/raas-spend. adminRequire() ya exige al administrador en router.php. */
function adminRaasSpendApi(): void {
    require_once __DIR__ . '/admin-accounts-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Método no permitido']); return; }
    $list = adminAccountsList();
    if (!$list['ok']) { http_response_code(503); echo json_encode($list, JSON_UNESCAPED_UNICODE); return; }
    $entries = adminRaasSpendEntries(array_column($list['accounts'], 'id'));
    if ($entries === null) { http_response_code(503); echo json_encode(['ok' => false, 'error' => 'No se pudo leer la bitácora de cobros. Revisa la base de datos compartida.'], JSON_UNESCAPED_UNICODE); return; }
    $payments = adminRaasDebtPayments(array_column($list['accounts'], 'id'));
    if ($payments === null) { http_response_code(503); echo json_encode(['ok' => false, 'error' => 'No se pudieron leer los pagos RaaS. Revisa la base de datos compartida.'], JSON_UNESCAPED_UNICODE); return; }
    $out = adminRaasSpendReport($list['accounts'], $entries, raasDebtNow(), $payments) + ['truncated' => $list['truncated']];
    echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/**
 * POST /api/admin/raas-payment: registrar un pago o ajuste de una cuenta, o anular uno registrado por error.
 * {id, email, action: "add", usd, kind: "pago"|"ajuste", note} · {id, email, action: "void", paymentId}
 * adminRequire() ya exige el administrador en router.php; además, misma página de origen, la cuenta debe existir con ese correo
 * y, con la doble entrada armada, una prueba de la llave de hardware para esa cuenta («raas-payment»). Todo queda auditado.
 */
function adminRaasPaymentApi(): void {
    require_once __DIR__ . '/admin-accounts-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $reply = function (array $body, int $status = 200): never { http_response_code($status); echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; };
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') $reply(['ok' => false, 'error' => 'Método no permitido'], 405);
    if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') $reply(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($in)) $reply(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    $id = strtolower((string)($in['id'] ?? ''));
    if (!raasDebtValidUid($id)) $reply(['ok' => false, 'error' => 'Cuenta no válida.'], 400);
    if (!function_exists('adminRequireAction')) require_once __DIR__ . '/admin-passkey-lib.php';
    adminRequireAction('raas-payment', $id);   // con doble entrada: la llave, para esta cuenta
    $loaded = adminAccountsLoad($id, (string)($in['email'] ?? ''));
    if ($loaded['user'] === null) $reply(['ok' => false, 'error' => $loaded['error']], $loaded['status']);
    $email = (string)$loaded['user']['email'];
    $by = substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16);
    $action = (string)($in['action'] ?? '');
    try {
        if ($action === 'add') {
            $p = raasDebtAddPayment($id, (float)($in['usd'] ?? 0), (string)($in['kind'] ?? ''), (string)($in['note'] ?? ''), $by);
            adminAccountsAudit('raas-payment:' . $p['kind'] . ':' . number_format($p['usd'], 2, '.', ''), $id, $email);
        } elseif ($action === 'void') {
            $pid = (string)($in['paymentId'] ?? '');
            if (preg_match('/^[a-f0-9]{12}$/D', $pid) !== 1 || !raasDebtVoidPayment($id, $pid, $by)) $reply(['ok' => false, 'error' => 'Ese pago no existe o ya estaba anulado.'], 404);
            adminAccountsAudit('raas-payment-void:' . $pid, $id, $email);
        } else $reply(['ok' => false, 'error' => 'Acción no válida.'], 400);
    } catch (InvalidArgumentException $e) { $reply(['ok' => false, 'error' => $e->getMessage()], 400); }
    catch (Throwable $e) { error_log('[raas-payment] ' . get_class($e)); $reply(['ok' => false, 'error' => 'No se pudo guardar. Inténtalo de nuevo.'], 503); }
    $entries = adminRaasSpendEntries([$id]);
    $charges = $entries === null ? null : ($entries[$id] ?? []);
    $debt = $charges === null ? null : raasDebtCompute(raasDebtChargesFrom($charges), raasDebtPayments($id), raasDebtNow());
    if ($debt !== null) unset($debt['months']);
    $reply(['ok' => true, 'debt' => $debt]);
}

/**
 * GET/POST /api/admin/raas-prices: los precios RaaS de cada herramienta (platform-raas-lib.php, raasSetPrice).
 * GET: cada herramienta con su precio vigente y el de partida, y los últimos cambios.
 * POST {key, usd}: pone un precio (US$0.00–100.00); {key, usd: null} vuelve al de partida. Rige desde ese momento: los usos ya hechos
 * se quedan con el precio que tenían. adminRequire() ya exige el administrador en router.php; además, misma página de origen y, con la
 * doble entrada armada, una prueba de la llave de hardware para esa herramienta («raas-price»). Cada cambio queda auditado.
 */
function adminRaasPricesApi(): void {
    require_once __DIR__ . '/platform-raas-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $reply = function (array $body, int $status = 200): never { http_response_code($status); echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; };
    if (!function_exists('adminRequireAction')) require_once __DIR__ . '/admin-passkey-lib.php';
    // keyRequired: la llave se pide en este navegador (doble entrada activa y aún sin confirmar en esta sesión); grantedUntil: hasta cuándo no
    $lock = function (): array {
        $armed = !hashcodDesktopBridgeValid() && adminDualArmed();
        $until = $armed ? adminGrantUntil('raas-price') : null;
        return ['keyRequired' => $armed && $until === null, 'grantedUntil' => $until];
    };
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET') $reply(['ok' => true] + raasPriceAdminView() + $lock());
    if ($method !== 'POST') $reply(['ok' => false, 'error' => 'Método no permitido'], 405);
    if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') $reply(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $raw = file_get_contents('php://input', false, null, 0, 1025);
    $in = is_string($raw) && strlen($raw) <= 1024 ? json_decode($raw, true) : null;
    if (!is_array($in) || !is_string($in['key'] ?? null) || !array_key_exists('usd', $in) || !($in['usd'] === null || is_int($in['usd']) || is_float($in['usd']))) $reply(['ok' => false, 'error' => 'Solicitud no válida.'], 400);
    $key = $in['key'];
    if (!isset(raasDefaultCatalog()[$key])) $reply(['ok' => false, 'error' => 'Esa herramienta no existe.'], 404);
    adminRequireAction('raas-price', $key);   // con doble entrada: la llave, para esta herramienta
    $by = substr(hash('sha256', 'admin-audit|' . adminClientIp($_SERVER)), 0, 16);
    try { $set = raasSetPrice($key, $in['usd'] === null ? null : (float)$in['usd'], $by); }
    catch (InvalidArgumentException $e) { $reply(['ok' => false, 'error' => $e->getMessage()], 400); }
    catch (Throwable $e) { error_log('[raas-price] ' . get_class($e)); $reply(['ok' => false, 'error' => 'No se pudo guardar el precio. Inténtalo de nuevo.'], 503); }
    if ($set['change']) adminAuditAppend('raas-price', ['key' => $key, 'from' => $set['change']['from'], 'to' => $set['change']['to']]);
    $reply(['ok' => true, 'price' => $set['price']] + raasPriceAdminView() + $lock());
}
