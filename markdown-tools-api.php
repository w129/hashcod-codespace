<?php
declare(strict_types=1);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/markdown-tools-lib.php';

$locks = [];
try {
    if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'POST') throw markdownToolsFailure('METHOD', 405);
    $site = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    if (!mldsaOriginAllowed() || $site === 'cross-site' || (empty($_SERVER['HTTP_ORIGIN']) && $site !== 'same-origin')) throw markdownToolsFailure('ORIGIN', 403);
    $session = hashcodAuthSession();
    if (!is_array($session) || !is_string($session['uid'] ?? null) || preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iD', $session['uid']) !== 1) throw markdownToolsFailure('AUTH', 401);
    platformPeriodGuard(true);
    $rate = securityRateAllowSliding('markdown-tools-user', 12, 60, 'acct-' . substr(hash('sha256', $session['uid']), 0, 32));
    $ipRate = securityRateAllowSliding('markdown-tools-ip', 20, 60);
    if (empty($rate['allowed']) || empty($ipRate['allowed'])) { header('Retry-After: 10'); throw markdownToolsFailure('RATE', 429); }
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > MARKDOWN_TOOLS_UPLOAD_LIMIT + 1048576) throw markdownToolsFailure('SIZE', 413);
    $type = strtolower(trim(explode(';', (string)($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
    if ($type === 'application/json') $payload = markdownToolsPayload(markdownToolsBody());
    elseif ($type === 'multipart/form-data') {
        if (array_diff(array_keys($_FILES), ['file'])) throw markdownToolsFailure('INVALID');
        $payload = markdownToolsPayload($_POST, is_array($_FILES['file'] ?? null) ? $_FILES['file'] : null);
    } else throw markdownToolsFailure('INVALID');
    $base = markdownToolsPrivateDirectory();
    $locks[] = markdownToolsLock($base, 'user-' . substr(hash('sha256', $session['uid']), 0, 32));
    $locks[] = markdownToolsLock($base, 'worker');
    $result = markdownToolsRun($payload, __DIR__ . '/tools/markdown-edit');
    foreach ($locks as $lock) { flock($lock, LOCK_UN); fclose($lock); }
    $locks = [];
    hcsJson($result);
} catch (Throwable $error) {
    foreach ($locks as $lock) { flock($lock, LOCK_UN); fclose($lock); }
    $code = $error instanceof RuntimeException && in_array($error->getMessage(), ['AUTH', 'ORIGIN', 'METHOD', 'RATE', 'BUSY', 'SIZE', 'FORMAT', 'INVALID', 'UNSAFE_CONTENT', 'EMPTY', 'UNAVAILABLE', 'TIMEOUT', 'STORAGE', 'PROCESSING'], true) ? $error->getMessage() : 'PROCESSING';
    $status = $error instanceof RuntimeException && in_array($error->getCode(), [400, 401, 403, 405, 413, 429, 502, 503, 504], true) ? $error->getCode() : 502;
    hcsJson(['ok' => false, 'code' => $code, 'error' => markdownToolsError($code)], $status);
}
