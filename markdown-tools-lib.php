<?php
declare(strict_types=1);

const MARKDOWN_TOOLS_TEXT_LIMIT = 1048576;
const MARKDOWN_TOOLS_UPLOAD_LIMIT = 8388608;
const MARKDOWN_TOOLS_OUTPUT_LIMIT = 16777216;

function markdownToolsFailure(string $code, int $status = 400): RuntimeException { return new RuntimeException($code, $status); }

function markdownToolsError(string $code): string {
    return [
        'METHOD' => 'Esta herramienta requiere una solicitud POST.',
        'ORIGIN' => 'Abre esta herramienta desde la plataforma.',
        'AUTH' => 'Inicia sesión para usar las herramientas Markdown.',
        'RATE' => 'Has realizado demasiadas solicitudes. Espera un momento.',
        'BUSY' => 'Hay otro documento en procesamiento. Inténtalo de nuevo en un momento.',
        'SIZE' => 'El documento o resultado supera el tamaño permitido.',
        'FORMAT' => 'Elige un archivo PDF, DOCX, PPTX, XLSX, HTML, CSV o TXT válido.',
        'INVALID' => 'La solicitud de Markdown no es válida.',
        'UNSAFE_CONTENT' => 'La presentación no admite cabeceras YAML, imágenes, inclusiones ni ejecución de código.',
        'EMPTY' => 'El documento no contiene texto que se pueda convertir.',
        'UNAVAILABLE' => 'Esta herramienta no está instalada en este entorno.',
        'TIMEOUT' => 'El procesamiento tardó demasiado. Prueba un documento más pequeño.',
        'STORAGE' => 'No se pudo preparar el procesamiento temporal.',
    ][$code] ?? 'No se pudo procesar el documento. Tu borrador no cambió.';
}

function markdownToolsBody(): array {
    $limit = 6 * MARKDOWN_TOOLS_TEXT_LIMIT + 1024;
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > $limit) throw markdownToolsFailure('SIZE', 413);
    $raw = file_get_contents('php://input', false, null, 0, $limit + 1);
    if (!is_string($raw) || strlen($raw) > $limit) throw markdownToolsFailure('SIZE', 413);
    try { $value = json_decode($raw, true, 8, JSON_THROW_ON_ERROR); }
    catch (JsonException $error) { throw markdownToolsFailure('INVALID'); }
    if (!is_array($value) || array_is_list($value)) throw markdownToolsFailure('INVALID');
    return $value;
}

function markdownToolsPayload(array $body, ?array $file = null): array {
    $action = $body['action'] ?? null;
    if (!is_string($action) || !in_array($action, ['lint', 'lint-fix', 'convert', 'present'], true)) throw markdownToolsFailure('INVALID');
    if ($action !== 'convert') {
        if ($file !== null || array_diff(array_keys($body), ['action', 'content'])) throw markdownToolsFailure('INVALID');
        $content = $body['content'] ?? null;
        if (!is_string($content) || preg_match('//u', $content) !== 1 || str_contains($content, "\0")) throw markdownToolsFailure('INVALID');
        if (strlen($content) > MARKDOWN_TOOLS_TEXT_LIMIT) throw markdownToolsFailure('SIZE', 413);
        return ['action' => $action, 'content' => $content];
    }
    if (array_keys($body) !== ['action'] || $file === null) throw markdownToolsFailure('INVALID');
    $uploadError = $file['error'] ?? UPLOAD_ERR_NO_FILE;
    if ($uploadError === UPLOAD_ERR_INI_SIZE || $uploadError === UPLOAD_ERR_FORM_SIZE) throw markdownToolsFailure('SIZE', 413);
    if ($uploadError !== UPLOAD_ERR_OK || !is_string($file['tmp_name'] ?? null) || !is_uploaded_file($file['tmp_name'])) throw markdownToolsFailure('INVALID');
    $filename = $file['name'] ?? null;
    if (!is_string($filename) || strlen($filename) > 255 || preg_match('//u', $filename) !== 1 || preg_match('/[\x00-\x1f\\\\\/:]/', $filename)) throw markdownToolsFailure('FORMAT');
    $extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    if (!in_array($extension, ['pdf', 'docx', 'pptx', 'xlsx', 'html', 'htm', 'csv', 'txt'], true)) throw markdownToolsFailure('FORMAT');
    $size = filesize($file['tmp_name']);
    if ($size === false || $size < 1 || $size > MARKDOWN_TOOLS_UPLOAD_LIMIT) throw markdownToolsFailure('SIZE', 413);
    $data = file_get_contents($file['tmp_name'], false, null, 0, MARKDOWN_TOOLS_UPLOAD_LIMIT + 1);
    if (!is_string($data) || strlen($data) !== $size) throw markdownToolsFailure('STORAGE', 503);
    return ['action' => 'convert', 'filename' => $filename, 'data' => base64_encode($data)];
}

function markdownToolsEnvironment(string $root): array {
    $windows = PHP_OS_FAMILY === 'Windows';
    $environment = ['PATH' => $root . '/bin' . PATH_SEPARATOR . dirname(PHP_BINARY) . PATH_SEPARATOR . ($windows ? (string)getenv('SystemRoot') . '/System32' : '/usr/local/bin:/usr/bin:/bin'), 'MARKDOWN_TOOLS_ROOT' => $root, 'LANG' => 'C.UTF-8', 'PYTHONNOUSERSITE' => '1', 'PYTHONDONTWRITEBYTECODE' => '1'];
    foreach (['SystemRoot', 'WINDIR'] as $key) { $value = getenv($key); if (is_string($value) && $value !== '') $environment[$key] = $value; }
    $defaults = ['MARKDOWN_PRESENTERM_BIN' => $root . '/bin/presenterm' . ($windows ? '.exe' : '')];
    if ($windows) $defaults += ['MARKDOWN_RUBY_BIN' => $root . '/runtime/ruby/bin/ruby.exe', 'MARKDOWN_MDL_SCRIPT' => $root . '/runtime/ruby/gems/gems/mdl-0.18.1/bin/mdl', 'MARKDOWN_CONVERTER_BIN' => $root . '/runtime/converter/converter.exe', 'GEM_HOME' => $root . '/runtime/ruby/gems', 'GEM_PATH' => $root . '/runtime/ruby/gems'];
    foreach (['MARKDOWN_MDL_BIN', 'MARKDOWN_RUBY_BIN', 'MARKDOWN_MDL_SCRIPT', 'MARKDOWN_PYTHON_BIN', 'MARKDOWN_CONVERTER_BIN', 'MARKDOWN_PRESENTERM_BIN', 'GEM_HOME', 'GEM_PATH'] as $key) {
        $configured = getenv($key);
        if (is_string($configured) && $configured !== '') $environment[$key] = $configured;
        elseif (isset($defaults[$key])) $environment[$key] = $defaults[$key];
    }
    return $environment;
}

function markdownToolsPrivateDirectory(): string {
    $path = sys_get_temp_dir() . '/hashcod-markdown-' . substr(hash('sha256', __DIR__), 0, 16);
    if (is_link($path)) throw markdownToolsFailure('STORAGE', 503);
    if (!is_dir($path) && !@mkdir($path, 0700) && !is_dir($path)) throw markdownToolsFailure('STORAGE', 503);
    @chmod($path, 0700);
    return $path;
}

function markdownToolsLock(string $base, string $name) {
    $path = $base . '/' . $name . '.lock';
    if (is_link($path)) throw markdownToolsFailure('STORAGE', 503);
    $lock = @fopen($path, 'c');
    if (!is_resource($lock)) throw markdownToolsFailure('STORAGE', 503);
    @chmod($path, 0600);
    if (!flock($lock, LOCK_EX | LOCK_NB)) { fclose($lock); throw markdownToolsFailure('BUSY', 429); }
    return $lock;
}

function markdownToolsResult(array $result, string $action): array {
    if (!is_bool($result['ok'] ?? null)) throw markdownToolsFailure('PROCESSING', 502);
    if (!$result['ok']) {
        $codes = ['SIZE' => 413, 'INVALID' => 400, 'FORMAT' => 400, 'UNSAFE_CONTENT' => 400, 'EMPTY' => 400, 'UNAVAILABLE' => 503, 'TIMEOUT' => 504, 'STORAGE' => 503];
        $code = is_string($result['code'] ?? null) && isset($codes[$result['code']]) ? $result['code'] : 'PROCESSING';
        throw markdownToolsFailure($code, $codes[$code] ?? 502);
    }
    $clean = ['ok' => true];
    foreach (['markdown' => MARKDOWN_TOOLS_TEXT_LIMIT, 'html' => 5242880] as $key => $limit) {
        if (!array_key_exists($key, $result)) continue;
        if (!is_string($result[$key]) || strlen($result[$key]) > $limit || preg_match('//u', $result[$key]) !== 1 || str_contains($result[$key], "\0")) throw markdownToolsFailure('SIZE', 413);
        $clean[$key] = $result[$key];
    }
    if (array_key_exists('issues', $result)) {
        if (!is_array($result['issues'])) throw markdownToolsFailure('PROCESSING', 502);
        $clean['issues'] = [];
        foreach (array_slice($result['issues'], 0, 2000) as $issue) {
            if (!is_array($issue) || !is_int($issue['line'] ?? null) || $issue['line'] < 1 || !is_string($issue['rule'] ?? null) || preg_match('/^MD\d{3}$/D', $issue['rule']) !== 1 || !is_string($issue['message'] ?? null) || strlen($issue['message']) > 1000 || preg_match('//u', $issue['message']) !== 1) throw markdownToolsFailure('PROCESSING', 502);
            $clean['issues'][] = ['line' => $issue['line'], 'rule' => $issue['rule'], 'message' => $issue['message']];
        }
        if (count($result['issues']) > 2000) $clean['truncated'] = true;
    }
    if (in_array($action, ['lint', 'lint-fix'], true) && !isset($clean['issues'])) $clean['issues'] = [];
    if (in_array($action, ['convert', 'lint-fix'], true) && !isset($clean['markdown'])) throw markdownToolsFailure('PROCESSING', 502);
    if ($action === 'present' && !isset($clean['html'])) throw markdownToolsFailure('PROCESSING', 502);
    return $clean;
}

function markdownToolsRun(array $payload, string $root, float $timeout = 40.0): array {
    $executable = $root . '/bin/hashcod-markdown' . (PHP_OS_FAMILY === 'Windows' ? '.exe' : '');
    if (!is_file($executable) || (PHP_OS_FAMILY !== 'Windows' && !is_executable($executable))) throw markdownToolsFailure('UNAVAILABLE', 503);
    $directory = markdownToolsPrivateDirectory() . '/request-' . bin2hex(random_bytes(16));
    if (!mkdir($directory, 0700)) throw markdownToolsFailure('STORAGE', 503);
    $process = null;
    try {
        $input = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        if (strlen($input) > 12582912) throw markdownToolsFailure('SIZE', 413);
        if (file_put_contents($directory . '/input.json', $input) !== strlen($input)) throw markdownToolsFailure('STORAGE', 503);
        chmod($directory . '/input.json', 0600);
        foreach (['output.json', 'error.log'] as $file) {
            if (file_put_contents($directory . '/' . $file, '') === false) throw markdownToolsFailure('STORAGE', 503);
            chmod($directory . '/' . $file, 0600);
        }
        $environment = markdownToolsEnvironment($root);
        foreach (['HOME', 'TMP', 'TEMP', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME'] as $key) $environment[$key] = $directory;
        $process = @proc_open([$executable], [0 => ['file', $directory . '/input.json', 'r'], 1 => ['file', $directory . '/output.json', 'w'], 2 => ['file', $directory . '/error.log', 'w']], $pipes, $root, $environment, ['bypass_shell' => true]);
        if (!is_resource($process)) throw markdownToolsFailure('UNAVAILABLE', 503);
        $started = microtime(true);
        while (true) {
            $status = proc_get_status($process);
            foreach (['output.json' => MARKDOWN_TOOLS_OUTPUT_LIMIT, 'error.log' => 65536] as $file => $limit) {
                clearstatcache(true, $directory . '/' . $file);
                if ((int)filesize($directory . '/' . $file) > $limit) throw markdownToolsFailure('SIZE', 413);
            }
            if (!$status['running']) break;
            if (microtime(true) - $started > $timeout) throw markdownToolsFailure('TIMEOUT', 504);
            usleep(20000);
        }
        if (($status['exitcode'] ?? -1) > 0) throw markdownToolsFailure('PROCESSING', 502);
        $output = file_get_contents($directory . '/output.json', false, null, 0, MARKDOWN_TOOLS_OUTPUT_LIMIT + 1);
        if (!is_string($output) || strlen($output) > MARKDOWN_TOOLS_OUTPUT_LIMIT) throw markdownToolsFailure('SIZE', 413);
        $result = json_decode($output, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($result)) throw markdownToolsFailure('PROCESSING', 502);
        return markdownToolsResult($result, (string)$payload['action']);
    } catch (JsonException $error) { throw markdownToolsFailure('PROCESSING', 502); }
    finally {
        if (is_resource($process)) { $status = proc_get_status($process); if ($status['running']) proc_terminate($process, 9); proc_close($process); }
        $remove = static function (string $path) use (&$remove): void { if (is_dir($path) && !is_link($path)) { foreach (scandir($path) ?: [] as $name) if ($name !== '.' && $name !== '..') $remove($path . '/' . $name); @rmdir($path); } else @unlink($path); };
        if (is_dir($directory)) $remove($directory);
    }
}
