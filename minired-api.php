<?php
declare(strict_types=1);
require_once __DIR__ . '/minired-client-auth.php';

final class MiniredPublicError extends RuntimeException {
    public int $status;
    public string $publicCode;
    public function __construct(int $status, string $code, string $message) {
        parent::__construct($message); $this->status = $status; $this->publicCode = $code;
    }
}
function miniredFail(int $status, string $code, string $message): void { throw new MiniredPublicError($status, $code, $message); }

function miniredRoute(string $path): ?array {
    $routes = [
        '/api/minired/status' => ['GET', 'status'],
        '/api/minired/package' => ['POST', 'package'], '/api/desplegar' => ['POST', 'package'],
        '/api/predecir-rol' => ['POST', 'predict'], '/api/v1/predict' => ['POST', 'predict'],
        '/api/minired/feedback' => ['POST', 'feedback'],
        '/api/exportar-yaml-aprendido' => ['GET', 'export'],
        '/api/minired/connection' => ['POST', 'connection'],
        '/api/minired/entrenar-mrn-a01' => ['POST', 'train_mrn_a01'],
    ];
    return $routes[$path] ?? null;
}

function miniredText($value, int $characters): bool {
    if (!is_string($value) || trim($value) === '' || strlen($value) > $characters * 4
        || preg_match('//u', $value) !== 1 || preg_match('/\p{C}/u', $value)) return false;
    return preg_match_all('/./us', trim($value)) <= $characters;
}

function miniredRolesSkills($value): array {
    if (!is_array($value)) miniredFail(422, 'invalid_roles_skills', 'roles_skills debe ser un objeto JSON.');
    $encoded = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($encoded) || strlen($encoded) > 512 * 1024) miniredFail(422, 'invalid_roles_skills', 'roles_skills supera el tamaño permitido.');
    return $value;
}

function miniredSkills($input): array {
    if (!is_array($input) || !array_is_list($input) || count($input) < 1 || count($input) > 4096) miniredFail(422, 'invalid_skills', 'Envía una lista de entre 1 y 4096 skills.');
    $skills = [];
    foreach ($input as $skill) {
        if (!miniredText($skill, 160)) miniredFail(422, 'invalid_skills', 'Cada skill debe ser texto válido de hasta 160 caracteres.');
        $skills[] = trim($skill);
    }
    $skills = array_values(array_unique($skills));
    if (strlen((string)json_encode($skills, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) > 256 * 1024) miniredFail(422, 'invalid_skills', 'El perfil de skills supera el tamaño permitido.');
    return $skills;
}

function miniredInteger($value, int $minimum, int $maximum): ?int {
    if (is_int($value)) return $value >= $minimum && $value <= $maximum ? $value : null;
    if (!is_string($value) || preg_match('/^(0|[1-9][0-9]{0,17})$/D', $value) !== 1) return null;
    $number = filter_var($value, FILTER_VALIDATE_INT);
    return is_int($number) && $number >= $minimum && $number <= $maximum ? $number : null;
}

/** Pure application boundary. Production alone constructs validated identity and uploaded bytes. */
function miniredHandle(array $request, array $identity, array $dependencies): array {
    $route = miniredRoute($request['path'] ?? '');
    if ($route === null) miniredFail(404, 'not_found', 'La ruta no existe.');
    if (($request['method'] ?? '') !== $route[0]) miniredFail(405, 'method_not_allowed', 'Método no permitido.');
    if (!miniredUid($identity['uid'] ?? null) || !in_array($identity['mode'] ?? '', ['cookie', 'bearer'], true)) miniredFail(401, 'authentication_required', 'Inicia sesión o conecta tu software local.');
    $operation = $route[1];
    if ($operation === 'connection' && $identity['mode'] !== 'cookie') miniredFail(403, 'cookie_session_required', 'Conecta el software desde una sesión de la plataforma.');
    $body = $request['body'] ?? [];
    if (!is_array($body) || array_is_list($body) && $body !== []) miniredFail(400, 'invalid_json', 'Envía un objeto JSON válido.');
    if (in_array($operation, ['connection', 'package', 'train_mrn_a01'], true) && $identity['mode'] === 'cookie') {
        $code = $body['factory_code'] ?? '';
        if (!is_string($code) || preg_match('/^[0-9a-fA-F]{8}$/D', $code) !== 1 || !($dependencies['gate'])($code)) miniredFail(403, 'factory_code_required', 'Introduce el código vigente de la fábrica.');
    }
    if ($operation === 'connection') {
        $now = $dependencies['now'];
        $claims = miniredClientClaims($identity['session'], $identity['period'], $identity['host'], $identity['origin'], $identity['policy'], $now);
        if ($claims === null) miniredFail(403, 'subscription_required', 'La sesión o el acceso a herramientas ha caducado.');
        return ['status' => 200, 'data' => ['ok' => true, 'token' => ($dependencies['seal'])($claims), 'token_type' => 'Bearer', 'base_url' => $identity['origin'],
            'expires_at' => gmdate('c', $claims['exp']), 'expires_in' => $claims['exp'] - $now, 'server_now' => gmdate('c', $now), 'scope' => MINIRED_CLIENT_SCOPE]];
    }
    $payload = null;
    if ($operation === 'package') {
        $files = $request['files'] ?? [];
        if (isset($files['model'], $files['modelo_onnx'])) miniredFail(400, 'ambiguous_model', 'Envía un único archivo ONNX.');
        $model = $files['model'] ?? $files['modelo_onnx'] ?? null;
        $metadata = $files['metadata'] ?? null;
        if (!is_string($model) || $model === '' || strlen($model) > 8 * 1024 * 1024 || !is_string($metadata) || $metadata === '' || strlen($metadata) > 512 * 1024) miniredFail(422, 'invalid_package', 'Adjunta minired.onnx (máximo 8 MiB) y metadata.json (máximo 512 KiB).');
        $object = json_decode($metadata);
        if (!is_object($object) || json_last_error() !== JSON_ERROR_NONE) miniredFail(422, 'invalid_metadata', 'metadata.json debe contener un objeto JSON válido.');
        if (isset($files['vector_index']) && (!is_string($files['vector_index']) || strlen($files['vector_index']) > 512 * 1024 || !is_object(json_decode($files['vector_index'])) || json_last_error() !== JSON_ERROR_NONE)) miniredFail(422, 'invalid_vector_index', 'vector_index debe ser un objeto JSON de hasta 512 KiB.');
        $hash = $request['model_sha256'] ?? null;
        if ($hash !== null && (!is_string($hash) || !preg_match('/^[a-fA-F0-9]{64}$/D', $hash) || !hash_equals(strtolower($hash), hash('sha256', $model)))) miniredFail(422, 'model_hash_mismatch', 'La huella del modelo no coincide con el archivo recibido.');
        $payload = ['model_base64' => base64_encode($model), 'metadata' => $object];
    } elseif ($operation === 'predict') {
        if (isset($body['skills_usuario'], $body['skills']) && $body['skills_usuario'] !== $body['skills']) miniredFail(422, 'ambiguous_skills', 'Envía una única lista de skills.');
        $payload = ['skills_usuario' => miniredSkills($body['skills_usuario'] ?? $body['skills'] ?? null)];
    } elseif ($operation === 'feedback') {
        $role = $body['rol_correcto'] ?? null;
        if (!miniredText($role, 200)) miniredFail(422, 'invalid_role', 'Introduce un rol válido de hasta 200 caracteres.');
        $payload = ['rol_correcto' => trim($role)];
        if (array_key_exists('prediction_id', $body)) {
            if (!is_string($body['prediction_id']) || !preg_match('/^[a-zA-Z0-9_-]{1,128}$/D', $body['prediction_id'])) miniredFail(422, 'invalid_prediction', 'La predicción no es válida.');
            $payload['prediction_id'] = $body['prediction_id'];
        } else {
            $payload['skills_usuario'] = miniredSkills($body['skills_usuario'] ?? $body['skills'] ?? null);
        }
    } elseif ($operation === 'export') {
        $query = $request['query'] ?? [];
        $after = miniredInteger($query['after'] ?? 0, 0, PHP_INT_MAX);
        $limit = miniredInteger($query['limit'] ?? 100, 1, 500);
        if ($after === null || $limit === null) miniredFail(422, 'invalid_cursor', 'Usa after entero no negativo y limit entre 1 y 500.');
        $payload = ['after' => $after, 'limit' => $limit];
    } elseif ($operation === 'train_mrn_a01') {
        $rolesSkills = miniredRolesSkills($body['roles_skills'] ?? null);
        $epochs = miniredInteger($body['epocas'] ?? 400, 10, 600);
        if ($epochs === null) miniredFail(422, 'invalid_epochs', 'epocas debe ser un entero entre 10 y 600.');
        $payload = ['roles_skills' => $rolesSkills, 'epocas' => $epochs];
    }
    $result = ($dependencies['proxy'])($operation, $payload, $identity['uid']);
    $status = $result['status'] ?? 0;
    $data = $result['data'] ?? null;
    if (!is_int($status) || $status < 200 || $status >= 300 || !is_array($data) || ($data['ok'] ?? false) !== true) {
        // Upstream diagnostics and network details are private, including malformed JSON responses.
        if (in_array($status, [400, 404, 409, 422], true)) miniredFail($status, 'minired_request_rejected', 'La minired no pudo procesar la solicitud. Revisa el modelo, las skills o la predicción.');
        miniredFail(503, 'minired_unavailable', 'El servicio de miniredes no está disponible. Inténtalo de nuevo.');
    }
    if ($operation === 'package' && isset($request['files']['vector_index'])) $data['vector_index_activated'] = false;
    return ['status' => 200, 'data' => $data];
}

/** Fixed private peer: caller input can never select its URL or authentication headers. */
/** Carpeta del certificado del runtime (lo crea minired-runtime/serve.py al arrancar). */
function miniredTlsDir(): string { $d = trim((string)getenv('HASHCOD_MINIRED_TLS_DIR')); return rtrim($d !== '' ? $d : __DIR__ . '/data_storage/minired-tls', '/'); }
/**
 * TLS del salto al runtime (solo HTTPS, también en 127.0.0.1): su propio certificado como única CA, peer y host verificados y su clave
 * pública fijada (sha256 del SubjectPublicKeyInfo). Sin certificado todavía (el runtime no ha arrancado) devuelve null.
 */
function miniredTlsOptions(): ?array {
    $cert = miniredTlsDir() . '/cert.pem';
    if (!is_readable($cert)) return null;
    static $pins = [];
    $mtime = (int)@filemtime($cert);
    if (!isset($pins[$cert . '@' . $mtime])) {
        $pub = openssl_pkey_get_public((string)file_get_contents($cert));
        $pem = $pub ? (string)(openssl_pkey_get_details($pub)['key'] ?? '') : '';
        $der = base64_decode(preg_replace('/-----[^-]+-----|\s+/', '', $pem) ?? '', true);
        if (!$der) return null;
        $pins[$cert . '@' . $mtime] = 'sha256//' . base64_encode(hash('sha256', $der, true));
    }
    return [CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_CAINFO => $cert, CURLOPT_PINNEDPUBLICKEY => $pins[$cert . '@' . $mtime], CURLOPT_SSLVERSION => CURL_SSLVERSION_TLSv1_2];
}

function miniredPrivateProxy(string $operation, ?array $payload, string $owner): array {
    if (!in_array($operation, ['status', 'package', 'predict', 'feedback', 'export', 'train_mrn_a01', 'admin/models', 'admin/model', 'admin/assign', 'construir_mrn_a01', 'admin/publish'], true) || !miniredUid($owner) || !function_exists('curl_init')) return ['status' => 0];
    $key = trim((string)getenv('HASHCOD_MINIRED_INTERNAL_KEY'));
    if ($key === '') {
        $file = (string)getenv('HASHCOD_MINIRED_INTERNAL_KEY_FILE');
        if ($file === '') $file = __DIR__ . '/data_storage/security/minired-internal.key';
        if (is_readable($file) && filesize($file) <= 4096) $key = trim((string)file_get_contents($file));
    }
    if (!preg_match('/^[A-Za-z0-9_-]{32,256}$/D', $key)) return ['status' => 0];
    $tls = miniredTlsOptions();
    if ($tls === null) return ['status' => 0];
    $url = 'https://127.0.0.1:8098/internal/minired/' . ($operation === 'train_mrn_a01' ? 'mrn-a01/entrenar' : ($operation === 'construir_mrn_a01' ? 'mrn-a01/construir' : $operation));
    $method = in_array($operation, ['status', 'export', 'admin/models', 'admin/model'], true) ? 'GET' : 'POST';
    if ($method === 'GET' && $payload) $url .= '?' . http_build_query($payload);
    $response = ''; $overflow = false;
    $curl = curl_init($url);
    if ($curl === false) return ['status' => 0];
    $options = [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => 20,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_MAXREDIRS => 0, CURLOPT_PROXY => '', CURLOPT_NOPROXY => '*',
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/json',
            'X-Hashcod-Minired-Key: ' . $key, 'X-Hashcod-Minired-Owner: ' . $owner],
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$response, &$overflow): int {
            if (strlen($response) + strlen($chunk) > 4 * 1024 * 1024) { $overflow = true; return 0; }
            $response .= $chunk; return strlen($chunk);
        }];
    if ($method === 'POST') {
        $encoded = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($encoded)) { curl_close($curl); return ['status' => 0]; }
        $options[CURLOPT_POSTFIELDS] = $encoded;
    }
    curl_setopt_array($curl, $options + $tls);   // solo HTTPS, certificado fijado
    $ok = curl_exec($curl); $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE); curl_close($curl);
    if ($ok === false || $overflow) return ['status' => 0];
    $data = json_decode($response, true);
    return ['status' => $status, 'data' => is_array($data) ? $data : null, 'raw' => $response];   // raw: el JSON tal cual (un mapa {"0": …} no se vuelve lista)
}

function miniredReadUpload(array $file, int $maximum): string {
    if (($file['error'] ?? null) !== UPLOAD_ERR_OK || !is_int($file['size'] ?? null) || $file['size'] < 1 || $file['size'] > $maximum
        || !is_string($file['tmp_name'] ?? null) || !is_uploaded_file($file['tmp_name'])) miniredFail(422, 'invalid_upload', 'El archivo no se recibió correctamente o supera el tamaño permitido.');
    $bytes = file_get_contents($file['tmp_name'], false, null, 0, $maximum + 1);
    if (!is_string($bytes) || strlen($bytes) !== $file['size'] || strlen($bytes) > $maximum) miniredFail(422, 'invalid_upload', 'No se pudo leer el archivo recibido.');
    return $bytes;
}

function miniredEmit(array $result): void {
    http_response_code($result['status']);
    header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
    echo json_encode($result['data'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit;
}

/** Router entry point. No dependency override or request flag may skip production guards. */
function miniredApiServe(string $bootstrapSyncPath = ''): void {
    $path = $bootstrapSyncPath !== '' ? $bootstrapSyncPath : parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
    if (!is_string($path) || miniredRoute($path) === null) return;
    try {
        require_once __DIR__ . '/security.php';
        require_once __DIR__ . '/platform-period-lib.php';
        require_once __DIR__ . '/hin-factory-gate-lib.php';
        // Preserve hard IP/reputation blocks, but this authenticated native API cannot solve web challenges.
        $uri = $_SERVER['REQUEST_URI'];
        $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
        try { securityBootstrap('api'); } finally { $_SERVER['REQUEST_URI'] = $uri; }
        header_remove('Access-Control-Allow-Origin'); header_remove('Access-Control-Allow-Credentials');
        @set_time_limit(30);
        $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $route = miniredRoute($path);
        if ($route[0] !== $method) { header('Allow: ' . $route[0]); miniredFail(405, 'method_not_allowed', 'Método no permitido.'); }
        $ip = securityClientIp();
        $ipRate = securityRateAllowSliding('minired_ip_' . $route[1], in_array($route[1], ['package', 'train_mrn_a01'], true) ? 10 : 120, 60, $ip);
        if (!$ipRate['allowed']) miniredFail(429, 'rate_limited', 'Demasiadas solicitudes. Espera un minuto.');
        $origin = miniredExpectedOrigin($_SERVER);
        if ($origin === null) miniredFail(403, 'origin_rejected', 'El origen de la solicitud no es válido.');
        $bearer = miniredBearerHeader($_SERVER);
        if ($bearer === false) miniredFail(401, 'invalid_client_token', 'El token de conexión no es válido.');
        if (!miniredOriginAllowed($_SERVER, $origin, is_string($bearer), $method !== 'GET')) miniredFail(403, 'origin_rejected', 'La solicitud debe proceder de esta plataforma.');
        if (is_string($bearer)) {
            $identity = miniredValidateClientClaims(mldsaOpen($bearer), mldsaHost(), $origin, POLICY_CONSENT_VERSION, time(), 'hashcodAuthStillValid');
            if ($identity === null) miniredFail(401, 'invalid_client_token', 'La conexión ha caducado. Conecta de nuevo el software desde la fábrica.');
        } else {
            $session = hashcodAuthSession();
            if ($session === null) miniredFail(401, 'authentication_required', 'Inicia sesión para utilizar la fábrica de miniredes.');
            policyConsentGuard(); platformPeriodGuard(true);
            $identity = ['uid' => $session['uid'], 'mode' => 'cookie', 'session' => $session, 'period' => platformPeriodData(),
                'host' => mldsaHost(), 'origin' => $origin, 'policy' => POLICY_CONSENT_VERSION];
        }
        $ownerRate = securityRateAllowSliding('minired_owner_' . $route[1], in_array($route[1], ['package', 'train_mrn_a01'], true) ? 8 : 100, 60, 'owner:' . $identity['uid']);
        if (!$ownerRate['allowed']) miniredFail(429, 'rate_limited', 'Demasiadas solicitudes para esta cuenta. Espera un minuto.');
        $contentLength = $_SERVER['CONTENT_LENGTH'] ?? '0';
        $maximum = $route[1] === 'package' ? 10 * 1024 * 1024 : 2 * 1024 * 1024;
        if (miniredInteger($contentLength, 0, $maximum) === null) miniredFail(413, 'body_too_large', 'La solicitud supera el tamaño permitido.');
        $request = ['path' => $path, 'method' => $method, 'query' => $_GET, 'body' => [], 'files' => []];
        if ($route[1] === 'package') {
            if (stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data;') !== 0) miniredFail(415, 'multipart_required', 'Envía los archivos como multipart/form-data.');
            if (isset($_FILES['model'], $_FILES['modelo_onnx'])) miniredFail(400, 'ambiguous_model', 'Envía un único archivo ONNX.');
            foreach (['model' => 8 * 1024 * 1024, 'modelo_onnx' => 8 * 1024 * 1024, 'metadata' => 512 * 1024, 'vector_index' => 512 * 1024] as $field => $limit) {
                if (isset($_FILES[$field])) $request['files'][$field] = miniredReadUpload($_FILES[$field], $limit);
            }
            $request['body'] = ['factory_code' => $_POST['factory_code'] ?? ''];
            $request['model_sha256'] = $_SERVER['HTTP_X_MODEL_SHA256'] ?? null;
        } elseif ($method === 'POST') {
            if (!preg_match('#^application/json(?:\s*;|$)#i', (string)($_SERVER['CONTENT_TYPE'] ?? ''))) miniredFail(415, 'json_required', 'Envía un objeto application/json.');
            $raw = file_get_contents('php://input', false, null, 0, $maximum + 1);
            if (!is_string($raw) || strlen($raw) > $maximum) miniredFail(413, 'body_too_large', 'La solicitud supera el tamaño permitido.');
            $object = json_decode($raw);
            if (!is_object($object) || json_last_error() !== JSON_ERROR_NONE) miniredFail(400, 'invalid_json', 'Envía un objeto JSON válido.');
            $request['body'] = json_decode($raw, true);
        }
        miniredEmit(miniredHandle($request, $identity, ['now' => time(), 'gate' => 'hinGateVerifyCode', 'seal' => 'mldsaSeal', 'proxy' => 'miniredPrivateProxy']));
    } catch (MiniredPublicError $error) {
        miniredEmit(['status' => $error->status, 'data' => ['ok' => false, 'code' => $error->publicCode, 'error' => $error->getMessage()]]);
    } catch (Throwable $error) {
        miniredEmit(['status' => 503, 'data' => ['ok' => false, 'code' => 'minired_unavailable', 'error' => 'El servicio de miniredes no está disponible. Inténtalo de nuevo.']]);
    }
}
