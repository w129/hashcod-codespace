<?php
declare(strict_types=1);
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/code-editor-library-lib.php';
function hceLibraryJson(array $data, int $status=200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: private, no-store, max-age=0');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? ''));
if (!in_array($method, ['GET','POST'], true)) { header('Allow: GET, POST'); hceLibraryJson(['ok'=>false,'error'=>'Método no permitido.'],405); }
if (!mldsaOriginAllowed() || strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')) === 'cross-site') hceLibraryJson(['ok'=>false,'error'=>'Origen no permitido.'],403);
$session = hashcodAuthSession();
if (!$session || ($session['guestUntil'] ?? 0) > 0) hceLibraryJson(['ok'=>false,'error'=>'Inicia sesión en una cuenta permanente para guardar archivos.'],401);
platformPeriodGuard(true);
$owner = hceLibraryKey($session['uid']);
$rate = securityRateAllowSliding('code_editor_library_' . strtolower($method), 60, 60, $owner);
if (empty($rate['allowed'])) hceLibraryJson(['ok'=>false,'error'=>'Demasiadas solicitudes.'],429);
try {
    if (!sharedKvEnabled()) throw new RuntimeException('Storage unavailable');
    if ($method === 'GET') {
        $files = hceLibraryDecode(sharedKvGet(HCE_LIBRARY_NS, $owner));
        if (isset($_GET['id'])) {
            $id = $_GET['id'];
            if (!hceLibraryId($id)) hceLibraryJson(['ok'=>false,'error'=>'Identificador inválido.'],400);
            if (!isset($files[$id])) hceLibraryJson(['ok'=>false,'error'=>'Archivo no encontrado.'],404);
            hceLibraryJson(['ok'=>true,'file'=>$files[$id]]);
        }
        $list = array_values(array_map('hceLibraryMetadata', $files));
        usort($list, static fn($a,$b)=>strcmp($a['name'],$b['name']));
        hceLibraryJson(['ok'=>true,'files'=>$list]);
    }
    if (strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''),'XMLHttpRequest') !== 0 || !str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) hceLibraryJson(['ok'=>false,'error'=>'Solicitud no permitida.'],403);
    $raw = file_get_contents('php://input', false, null, 0, 4194305);
    if (!is_string($raw) || strlen($raw)>4194304) hceLibraryJson(['ok'=>false,'error'=>'Solicitud demasiado grande.'],413);
    $body = json_decode($raw, true);
    if (!is_array($body)) hceLibraryJson(['ok'=>false,'error'=>'JSON inválido.'],400);
    $result = null;
    $ok = sharedKvUpdate(HCE_LIBRARY_NS,$owner,static function(?string $cur) use ($body,&$result) {
        [$next,$result] = hceLibraryMutate(hceLibraryDecode($cur),$body);
        return ['write',json_encode($next,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)];
    },true);
    if (!$ok) throw new RuntimeException('Write failed');
    hceLibraryJson(['ok'=>true,'file'=>$result]);
} catch (DomainException $e) {
    hceLibraryJson(['ok'=>false,'error'=>$e->getMessage()], in_array($e->getCode(),[400,404,409,413],true)?$e->getCode():400);
} catch (Throwable $e) {
    error_log('[code-editor-library] ' . get_class($e));
    hceLibraryJson(['ok'=>false,'error'=>'No se pudo acceder al almacenamiento permanente. Inténtalo de nuevo.'],503);
}
