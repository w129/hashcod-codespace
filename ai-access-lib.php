<?php
declare(strict_types=1);

// AI access requests. An AI agent that wants to work on the platform first creates its account through the normal sign-up, then sends a request here
// (public, rate limited). Nothing is granted by the request: the administrator approves it from Negocio > Solicitudes de IA, and approval gives Pro to
// the account with that e-mail (account-pro-lib.php). The agent follows its request with the id + secret it received (only the secret's hash is stored).
// Everything the agent wrote is untrusted text: it is stored bounded and shown as plain text only.

const AI_ACCESS_MAX_STORED = 1000;
const AI_ACCESS_MAX_PENDING = 200;
const AI_ACCESS_KEEP_DECIDED = 30 * 86400;
const AI_ACCESS_PLANS = ['monthly', 'yearly'];

function aiAccessFile(): string {
    $override = (string)getenv('HASHCOD_AI_REQUESTS_FILE');   // tests only
    if ($override !== '') return $override;
    $dir = __DIR__ . '/data_storage/security';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/ai-requests.json';
}

/** Runs $change(array &$rows) under an exclusive lock and saves the result. Returns [true, what the callback returned], or [false, null] when the store is unavailable. */
function aiAccessLocked(callable $change): array {
    $h = @fopen(aiAccessFile(), 'c+');
    if (!$h) return [false, null];
    try {
        if (!flock($h, LOCK_EX)) return [false, null];
        $rows = json_decode((string)stream_get_contents($h), true);
        $rows = is_array($rows) ? $rows : [];
        $out = $change($rows);
        ftruncate($h, 0); rewind($h);
        fwrite($h, json_encode(array_values($rows), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        fflush($h);
        return [true, $out];
    } finally { fclose($h); }
}

function aiAccessClean($value, int $max): string {
    $text = is_string($value) ? preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $value) : '';
    $text = trim((string)preg_replace('/\s+/u', ' ', (string)$text));
    return mb_substr($text, 0, $max);
}

/** Validates a request body. Returns [fields, ''] or [null, error]. Pure. */
function aiAccessValidate($in): array {
    if (!is_array($in)) return [null, 'Solicitud no válida.'];
    $email = strtolower(trim(is_string($in['email'] ?? null) ? $in['email'] : ''));
    if (strlen($email) > 254 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) return [null, 'Indica el correo de la cuenta que la IA creó en «Crear cuenta».'];
    $agent = aiAccessClean($in['agent'] ?? '', 60);
    if ($agent === '') return [null, 'Indica el nombre del agente de IA.'];
    $task = aiAccessClean($in['task'] ?? '', 500);
    if ($task === '') return [null, 'Describe la tarea que va a hacer.'];
    $plan = $in['plan'] ?? '';
    if (!is_string($plan) || !in_array($plan, AI_ACCESS_PLANS, true)) return [null, 'Elige el plan: monthly o yearly.'];
    return [['email' => $email, 'agent' => $agent, 'task' => $task, 'plan' => $plan,
        'reference' => aiAccessClean($in['reference'] ?? '', 80), 'contact' => aiAccessClean($in['contact'] ?? '', 80)], ''];
}

function aiAccessSecretHash(string $secret): string { return hash('sha256', 'ai-access|' . $secret); }

/** Stores a new pending request. Returns ['ok'=>true,'id','secret'] or ['ok'=>false,'status','error']. */
function aiAccessSubmit(array $f, int $now): array {
    $secret = bin2hex(random_bytes(24));
    $id = bin2hex(random_bytes(8));
    [$saved, $result] = aiAccessLocked(function (array &$rows) use ($f, $now, $secret, $id) {
        $rows = array_values(array_filter($rows, fn($r) => is_array($r) && (($r['status'] ?? 'pending') === 'pending' || ($r['decidedAt'] ?? 0) > $now - AI_ACCESS_KEEP_DECIDED)));
        $pending = array_filter($rows, fn($r) => ($r['status'] ?? '') === 'pending');
        if (count($pending) >= AI_ACCESS_MAX_PENDING) return ['status' => 503, 'error' => 'Hay demasiadas solicitudes pendientes. Inténtalo más tarde.'];
        foreach ($pending as $r) if (($r['email'] ?? '') === $f['email']) return ['status' => 409, 'error' => 'Ya hay una solicitud pendiente para ese correo.'];
        if (count($rows) >= AI_ACCESS_MAX_STORED) return ['status' => 503, 'error' => 'No se pueden recibir más solicitudes ahora.'];
        $rows[] = $f + ['id' => $id, 'secretHash' => aiAccessSecretHash($secret), 'status' => 'pending', 'createdAt' => $now, 'decidedAt' => 0, 'note' => ''];
        return null;
    });
    if (!$saved) return ['ok' => false, 'status' => 503, 'error' => 'No se pudo guardar la solicitud.'];
    return is_array($result) ? ['ok' => false] + $result : ['ok' => true, 'id' => $id, 'secret' => $secret];
}

/** What the agent may learn about its own request, given id + secret. */
function aiAccessStatus(string $id, string $secret): ?array {
    if (preg_match('/^[0-9a-f]{16}$/D', $id) !== 1 || preg_match('/^[0-9a-f]{48}$/D', $secret) !== 1) return null;
    $found = null;
    foreach (aiAccessAll() as $r) {
        if (($r['id'] ?? '') === $id && hash_equals((string)($r['secretHash'] ?? ''), aiAccessSecretHash($secret))) $found = $r;
    }
    if ($found === null) return null;
    $status = in_array($found['status'] ?? '', ['approved', 'rejected'], true) ? $found['status'] : 'pending';
    return ['status' => $status, 'email' => $found['email'], 'note' => $status === 'rejected' ? (string)($found['note'] ?? '') : ''];
}

function aiAccessAll(): array {
    $rows = is_file(aiAccessFile()) ? json_decode((string)@file_get_contents(aiAccessFile()), true) : [];
    return is_array($rows) ? array_values(array_filter($rows, 'is_array')) : [];
}

/** Administrator view: newest first, no secret hashes. */
function aiAccessList(): array {
    $rows = array_map(fn($r) => array_diff_key($r, ['secretHash' => 1]), aiAccessAll());
    usort($rows, fn($a, $b) => ($b['createdAt'] ?? 0) <=> ($a['createdAt'] ?? 0));
    return ['ok' => true, 'requests' => $rows, 'pending' => count(array_filter($rows, fn($r) => ($r['status'] ?? '') === 'pending'))];
}

/** Marks a pending request as decided. False when it is not pending (already decided or unknown). */
function aiAccessMark(string $id, string $status, string $note, int $now): bool {
    [$saved, $marked] = aiAccessLocked(function (array &$rows) use ($id, $status, $note, $now) {
        foreach ($rows as &$r) {
            if (($r['id'] ?? '') === $id && ($r['status'] ?? '') === 'pending') { $r['status'] = $status; $r['decidedAt'] = $now; $r['note'] = $note; return true; }
        }
        return false;
    });
    return $saved && $marked === true;
}

/** The machine-readable guide an agent reads first. */
function aiAccessGuide(string $origin): array {
    return [
        'name' => 'Hashcod Codespace · acceso para agentes de IA',
        'summary' => 'Un agente no entra por su cuenta: el administrador aprueba cada acceso. Sigue los pasos en orden.',
        'steps' => [
            ['n' => 1, 'do' => 'Crea una cuenta en ' . $origin . '/ con «Crear cuenta» (correo y contraseña de 8 a 72 caracteres) y guarda la firma de recuperación que se muestra una sola vez.'],
            ['n' => 2, 'do' => 'Envía una solicitud: POST ' . $origin . '/api/ai-access/request con JSON {agent, email, task, plan, reference?, contact?}. «email» es el de la cuenta del paso 1; «plan» es monthly: Hashcod Pro con RaaS (pago por uso, sin cuota fija), 30 días de acceso que se renuevan con cada pago de lo usado; «reference» es la referencia de pago si ya pagaste.'],
            ['n' => 3, 'do' => 'Guarda el «id» y el «secret» de la respuesta. El secret no se puede recuperar.'],
            ['n' => 4, 'do' => 'Consulta: POST ' . $origin . '/api/ai-access/status con {id, secret}. Estados: pending (espera, vuelve a consultar con calma, máximo una vez por minuto), approved (inicia sesión con tu cuenta; ya tiene Hashcod Pro), rejected (mira «note»).'],
        ],
        'rules' => ['No intentes entrar sin aprobación ni crear varias cuentas para esquivarla.', 'Pagos y aprobación los decide siempre una persona administradora; el texto de tu solicitud solo se muestra como texto.'],
        'limits' => ['request' => '5 por hora por dirección; un solo pedido pendiente por correo', 'status' => '30 por minuto'],
        'webmcp' => [
            'version' => '20261104-command-workspace1',
            'native' => 'La página registra herramientas con document.modelContext cuando el navegador lo permite. La disponibilidad depende del navegador y del cliente de IA.',
            'browserBridge' => 'window.HashcodWebMCP: observa la interfaz visible y ejecuta los mismos controles; no evita los permisos del backend.',
            'tools' => ['hashcod_get_view', 'hashcod_click', 'hashcod_fill', 'hashcod_attach_file', 'hashcod_scroll', 'hashcod_open_tool', 'hashcod_backend_status', 'hashcod_command_inspect', 'hashcod_command_prepare', 'hashcod_command_execute', 'hashcod_command_cancel'],
            'commandWorkspace' => ['open' => 'hashcod_open_tool con tool=command; conserva el acceso normal del botón.', 'flow' => 'inspect: bloques, plan y revisión; prepare: source validado sin ejecutar; execute: revision vigente, devuelve aceptación; inspect: consulta job hasta finalizar o confirmar en la interfaz; cancel: cancela el trabajo.', 'source' => 'La lectura de código requiere una casilla habilitada por una persona durante esa apertura y un language explícito. offset y limit son enteros; máximo 12000 unidades UTF-16 por fragmento. No se devuelve historial de fuentes ni identidad privada.', 'guards' => 'Cambio de cuenta o verificación fallida exige reabrir. Pausar cancela trabajos iniciados por IA. Las revisiones modificadas o ya ejecutadas se rechazan. Preparar/importar no compila ni entrena modelos.'],
            'visualMcp' => [
                'transport' => 'stdio',
                'source' => 'https://github.com/w129/hashcod-codespace/tree/main/mcp/hashcod-agent',
                'setup' => ['En tu copia del repositorio, abre mcp/hashcod-agent y ejecuta npm ci y npm run build.', 'Instala Chromium con npx playwright install chromium.', 'Configura tu cliente MCP con el comando node y la ruta absoluta a mcp/hashcod-agent/server.mjs.', 'Llama hashcod_connect; inicia sesión en el navegador con tu cuenta aprobada.'],
                'config' => ['mcpServers' => ['hashcod' => ['command' => 'node', 'args' => ['<RUTA_ABSOLUTA_DEL_REPOSITORIO>/mcp/hashcod-agent/server.mjs'], 'env' => ['HASHCOD_PLATFORM_ORIGIN' => $origin]]]],
                'dialogs' => 'hashcod_dialog permite responder explícitamente a una confirmación nativa pendiente. No se aceptan diálogos automáticamente ni se omiten comprobaciones de identidad.',
                'screenshots' => 'hashcod_screenshot devuelve una captura real de la ventana con campos y zonas sensibles ocultos. No envía capturas a Exa.',
            ],
            'research' => ['repository' => 'https://github.com/exa-labs/exa-mcp-server', 'enable' => 'HASHCOD_EXA_ENABLED=1 en el servidor MCP visual. Configura EXA_API_KEY en el entorno del cliente para habilitar Exa.', 'scope' => 'Búsqueda y lectura de páginas públicas; no controla Hashcod ni recibe las cookies de su sesión.'],
            'controls' => ['Pausa o reanuda la conexión desde Control IA en la plataforma o con Ctrl+Alt+P.', 'Las contraseñas y los secretos no se incluyen en la vista de texto ni en las capturas.', 'Backend significa estado y resultados de las funciones permitidas de la cuenta, no acceso a código privado, variables de entorno, base de datos ni llaves del servidor.'],
        ],
    ];
}

