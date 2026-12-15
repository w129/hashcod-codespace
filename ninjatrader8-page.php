<?php
/**
 * Risk Control Cash en /ninjatrader8.
 * El precio cripto usa el ticker público de Binance, el mismo que llama CCXT (MIT).
 * El precio de futuros y acciones usa el gráfico público de Yahoo Finance, el mismo origen que yfinance (Apache-2.0).
 * Esta página no envía órdenes.
 */

function ninjatrader8SourcePath(): string
{
    return __DIR__ . '/ninjatrader8/TraderAssistant.cs';
}

function ninjatrader8PropGuardPath(): string
{
    return __DIR__ . '/ninjatrader8/PropGuardShield.cs';
}

function ninjatrader8V2Path(): string
{
    return __DIR__ . '/ninjatrader8/TraderAssistantV2.cs';
}

function ninjatrader8ShadowFile(): string
{
    return 'TraderAssistant.cs';
}

function ninjatrader8LockedFiles(): array
{
    return ['TraderAssistant.cs', 'PropGuardShield.cs', 'TraderAssistantV2.cs'];
}

function ninjatrader8IsLockedFile(string $file): bool
{
    return in_array($file, ninjatrader8LockedFiles(), true);
}

/** Caras circulares de Inkfolk (MIT), a la derecha del manual. El bundle guarda la elección. */
function ninjatrader8ProfilePickerHtml(): string
{
    $profiles = [
        ['id' => 'nora', 'name' => 'Nora', 'role' => 'Diseño'],
        ['id' => 'kai', 'name' => 'Kai', 'role' => 'Ingeniería'],
        ['id' => 'amir', 'name' => 'Amir', 'role' => 'Ingeniería'],
        ['id' => 'cleo', 'name' => 'Cleo', 'role' => 'Producto'],
        ['id' => 'sam', 'name' => 'Sam', 'role' => 'Operaciones'],
        ['id' => 'priya', 'name' => 'Priya', 'role' => 'Investigación'],
        ['id' => 'leo', 'name' => 'Leo', 'role' => 'Soporte'],
        ['id' => 'yuki', 'name' => 'Yuki', 'role' => 'Análisis'],
    ];
    $faces = '';
    foreach ($profiles as $index => $profile) {
        $id = htmlspecialchars($profile['id'], ENT_QUOTES, 'UTF-8');
        $name = htmlspecialchars($profile['name'], ENT_QUOTES, 'UTF-8');
        $role = htmlspecialchars($profile['role'], ENT_QUOTES, 'UTF-8');
        $faces .= '<a class="nt8-profile-face-btn" style="--i:' . $index . '" href="#nt8-profile" aria-label="' . $name . ', ' . $role . '">'
            . '<img class="nt8-profile-face" src="/ninjatrader8/profiles/' . $id . '.svg" width="44" height="44" alt=""></a>';
    }
    return '<details class="nt8-profile" id="nt8-profile"><summary class="nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger nt8-profile-trigger" aria-label="Elegir perfil"><span class="nt8-profile-empty" aria-hidden="true"></span><span>Perfil</span></summary>'
        . '<div class="nt8-profile-pop" role="dialog" aria-label="Elegir perfil"><p class="nt8-profile-center">Elige<small>Se guarda en esta página</small></p>'
        . '<div class="nt8-profile-ring" style="--nt8-shift:0" role="list">' . $faces . '</div></div></details>';
}

function ninjatrader8WhatsappUrlFor(string $productName = 'Trader Assistant'): string
{
    $msg = 'Hola DIKTATCART. Quiero solicitar el código de desbloqueo para ' . $productName . ' (NinjaTrader 8) en Hashcod Codespace.';
    return 'https://wa.me/18294721257?text=' . rawurlencode($msg);
}

function ninjatrader8ShadowWhatsappUrl(): string
{
    return ninjatrader8WhatsappUrlFor('Trader Assistant');
}

function ninjatrader8PropGuardWhatsappUrl(): string
{
    return ninjatrader8WhatsappUrlFor('PropGuardShield');
}

function ninjatrader8V2WhatsappUrl(): string
{
    return ninjatrader8WhatsappUrlFor('Trader Assistant V2');
}

function ninjatrader8ShadowLockHash(): string
{
    $envHash = getenv('NT8_SHADOW_LOCK_HASH');
    if (is_string($envHash)) {
        $trimmedHash = strtolower(trim($envHash));
        if (preg_match('/^[a-f0-9]{64}$/', $trimmedHash) === 1) {
            return $trimmedHash;
        }
    }
    $envCode = getenv('NT8_SHADOW_LOCK_CODE');
    if ((!is_string($envCode) || trim($envCode) === '') && function_exists('secretsGet')) {
        try {
            $vaultCode = secretsGet('NT8_SHADOW_LOCK_CODE');
            if (is_string($vaultCode) && trim($vaultCode) !== '') {
                $envCode = $vaultCode;
            }
        } catch (Throwable $e) {
            // Fall back to default salted digest when vault is unavailable.
        }
    }
    if (is_string($envCode)) {
        $normalized = preg_replace('/\s+/', '', $envCode);
        if (is_string($normalized) && $normalized !== '') {
            return hash('sha256', 'nt8-shadow-lock-v1:' . $normalized);
        }
    }
    // Salted SHA-256 digest of the default 6-digit access code (overridable via NT8_SHADOW_LOCK_CODE / NT8_SHADOW_LOCK_HASH).
    return '18d495474f9f0b36ac27955453c0c1418812c1ee6d8bc48791b5176e1707773c';
}

function ninjatrader8ShadowCookieKey(): string
{
    if (function_exists('secretsVaultMasterKey')) {
        try {
            $master = secretsVaultMasterKey();
            if (is_string($master) && $master !== '') {
                return hash_hmac('sha256', 'nt8-shadow-unlock-key-v1', $master, true);
            }
        } catch (Throwable $e) {
            // Fall through to deterministic local/runtime key.
        }
    }
    $seed = (string)(getenv('L8_VAULT_MASTER_KEY') ?: getenv('RAILWAY_SERVICE_ID') ?: 'local-nt8-key');
    return hash('sha256', 'nt8-shadow-unlock-local-v1:' . __DIR__ . ':' . $seed, true);
}

function ninjatrader8ShadowCookieSecure(): bool
{
    if (function_exists('securityIsHttps')) {
        return (bool)securityIsHttps();
    }
    $https = (string)($_SERVER['HTTPS'] ?? '');
    if ($https !== '' && strtolower($https) !== 'off') return true;
    return strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
}

function ninjatrader8ShadowHashTag(): string
{
    return substr(ninjatrader8ShadowLockHash(), 0, 8);
}

function ninjatrader8IsShadowUnlocked(): bool
{
    $raw = $_COOKIE['nt8_shadow_unlock'] ?? '';
    if (!is_string($raw) || $raw === '' || strlen($raw) > 256) {
        return false;
    }
    $parts = explode('.', $raw);
    if (count($parts) !== 4 || $parts[0] !== 'v1') {
        return false;
    }
    if (!ctype_digit($parts[1]) || !preg_match('/^[a-f0-9]{8}$/', $parts[2]) || !preg_match('/^[a-f0-9]{64}$/', $parts[3])) {
        return false;
    }
    $exp = (int)$parts[1];
    if ($exp <= time()) {
        return false;
    }
    if (!hash_equals(ninjatrader8ShadowHashTag(), $parts[2])) {
        return false;
    }
    $payload = $parts[0] . '.' . $parts[1] . '.' . $parts[2];
    $expected = hash_hmac('sha256', $payload, ninjatrader8ShadowCookieKey());
    return hash_equals($expected, $parts[3]);
}

function ninjatrader8IssueUnlockCookie(): void
{
    $exp = time() + 43200; // 12 hours
    $payload = 'v1.' . $exp . '.' . ninjatrader8ShadowHashTag();
    $sig = hash_hmac('sha256', $payload, ninjatrader8ShadowCookieKey());
    $token = $payload . '.' . $sig;
    setcookie('nt8_shadow_unlock', $token, [
        'expires' => $exp,
        'path' => '/ninjatrader8',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => ninjatrader8ShadowCookieSecure(),
    ]);
    $_COOKIE['nt8_shadow_unlock'] = $token;
}

function ninjatrader8ClearUnlockCookie(): void
{
    setcookie('nt8_shadow_unlock', '', [
        'expires' => time() - 3600,
        'path' => '/ninjatrader8',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => ninjatrader8ShadowCookieSecure(),
    ]);
    unset($_COOKIE['nt8_shadow_unlock']);
}

function ninjatrader8SameOriginOk(): bool
{
    $secFetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
    if ($secFetchSite === 'cross-site') {
        return false;
    }
    $host = strtolower(trim((string)($_SERVER['HTTP_HOST'] ?? '')));
    if ($host === '') {
        return true;
    }
    $hostOnly = strtolower((string)preg_replace('/:\d+$/', '', $host));
    $origin = trim((string)($_SERVER['HTTP_ORIGIN'] ?? ''));
    if ($origin !== '') {
        $originHost = strtolower((string)(parse_url($origin, PHP_URL_HOST) ?? ''));
        return $originHost !== '' && $originHost === $hostOnly;
    }
    $referer = trim((string)($_SERVER['HTTP_REFERER'] ?? ''));
    if ($referer !== '') {
        $refHost = strtolower((string)(parse_url($referer, PHP_URL_HOST) ?? ''));
        return $refHost !== '' && $refHost === $hostOnly;
    }
    return true;
}

function ninjatrader8ExtraScripts(): array
{
    return [
        ['file' => 'RccPriorDay.cs', 'name' => 'RCC Día previo', 'about' => 'Dibuja el máximo, el mínimo y el cierre del día anterior.'],
        ['file' => 'RccApertura.cs', 'name' => 'RCC Apertura', 'about' => 'Dibuja el precio de apertura de la sesión.'],
        ['file' => 'RccContratos.cs', 'name' => 'RCC Contratos', 'about' => 'Escribe cuántos contratos caben en el riesgo, con el valor del punto del instrumento.'],
    ];
}

function ninjatrader8CatalogPath(): string
{
    return __DIR__ . '/ninjatrader8/scripts-catalog.json';
}

function ninjatrader8Manifest(): ?array
{
    static $cached = null;
    if ($cached !== null) return $cached;
    $path = ninjatrader8CatalogPath();
    if (!is_file($path)) return null;
    $decoded = json_decode((string)file_get_contents($path), true);
    if (!is_array($decoded) || !isset($decoded['scripts']) || !is_array($decoded['scripts'])) return null;
    $cached = $decoded;
    return $cached;
}

function ninjatrader8AllowedSource(string $file): ?string
{
    if (!preg_match('/^[A-Za-z0-9]+\.cs$/', $file)) return null;
    $allowed = ['TraderAssistant.cs' => true, 'PropGuardShield.cs' => true, 'TraderAssistantV2.cs' => true];
    foreach (ninjatrader8ExtraScripts() as $script) $allowed[$script['file']] = true;
    $manifest = ninjatrader8Manifest();
    if ($manifest !== null) {
        foreach ($manifest['scripts'] as $entry) {
            if (is_array($entry) && is_string($entry['file'] ?? null)) {
                $allowed[$entry['file']] = true;
            }
        }
    }
    if (!isset($allowed[$file])) return null;
    $rootPath = __DIR__ . '/ninjatrader8/' . $file;
    if (is_file($rootPath)) return $rootPath;
    $libPath = __DIR__ . '/ninjatrader8/scripts/' . $file;
    return is_file($libPath) ? $libPath : null;
}

function ninjatrader8Bars(string $source, ?array $aboutOverride = null): array
{
    preg_match_all('/#region Barra (\d+) - ([^\r\n]+)\R(.*?)#endregion/s', $source, $matches, PREG_SET_ORDER);
    $about = $aboutOverride ?? [
        '1' => 'Identifica el equipo y lee license.ini.',
        '2' => 'La consola que se arrastra sobre el gráfico.',
        '3' => 'Cantidad fija o riesgo en porcentaje del saldo.',
        '4' => 'Comprar, vender, órdenes en espera y cerrar.',
        '5' => 'Stop, objetivo OCO, break even y trailing.',
        '6' => 'El candado del límite diario.',
        '7' => 'Salidas automáticas por niveles.',
        '8' => 'Cuentas seguidoras de una cuenta maestra.',
        '9' => 'Ejecuciones y el diario CSV.',
    ];
    $bars = [];
    foreach ($matches as $match) {
        $bars[] = [
            'n' => $match[1],
            'title' => trim($match[2]),
            'about' => $about[$match[1]] ?? '',
            'code' => trim($match[3]),
        ];
    }
    return $bars;
}

function ninjatrader8PropGuardAboutMap(): array
{
    return [
        '1' => 'HWID por equipo y firma criptográfica HMAC-SHA256 en PropGuardShield\\license.ini.',
        '2' => 'Panel WPF flotante blanco/negro inmune al Dark Skin, barra roja, botones -/+ y desplegables ▾.',
        '3' => 'Trailing Drawdown dinámico en vivo o EOD con High-Water Mark y colchón restante.',
        '4' => 'Psicología operativa anti-overtrading y anti-revenge con temporizador Cooldown.',
        '5' => 'Regla de consistencia para cuentas de fondeo sobre la ganancia del ciclo.',
        '6' => 'Ventana horaria de sesión y filtro de noticias de alto impacto (CPI, FOMC, NFP).',
        '7' => 'Vigilancia continua de órdenes/posiciones y candado automático en cuenta.',
        '8' => 'Persistencia de HWM y candado en settings_INSTRUMENTO.ini, logs y auditoría CSV.',
        '9' => 'Propiedades NinjaScript, edición directa en PreviewKeyDown y guía integrada.',
    ];
}

function ninjatrader8V2AboutMap(): array
{
    return [
        '1' => 'Propiedades, estado y cálculo de contratos (dinero o porcentaje, redondeo al entero más cercano).',
        '2' => 'Autorización por sesión: sin ella los botones están bloqueados.',
        '3' => 'Panel con degradado Titanium Mist y recuadro que explica qué hace el stop.',
        '4' => 'Órdenes con confirmación y copytrading a cuentas seguidoras (igual, riesgo propio o cantidad manual).',
        '5' => 'Ventana "Efectuar operación" con Confirmar y Cancelar (Cancelar por defecto).',
        '6' => 'Riesgo neto, comisiones, micros sugeridos, límite diario y drawdown móvil.',
        '7' => 'Stop real, break even, trailing y plantilla ATM. La línea del gráfico sigue el precio de la orden.',
        '8' => 'Plano dibujado, reloj, imán a máximo/mínimo o VWAP y alertas de proximidad.',
        '9' => 'Diario CSV, captura del gráfico y plantilla predeterminada.',
    ];
}

function ninjatrader8QuotePlan(string $raw): ?array
{
    $symbol = strtoupper(trim($raw));
    if ($symbol === '' || strlen($symbol) > 24) return null;
    if (preg_match('/^[A-Z0-9]{2,12}[\/-][A-Z0-9]{2,12}$/', $symbol) === 1) {
        $pair = str_replace(['/', '-'], '', $symbol);
        return [
            'kind' => 'ccxt',
            'symbol' => $symbol,
            'source' => 'Binance vía CCXT',
            'url' => 'https://api.binance.com/api/v3/ticker/price?symbol=' . rawurlencode($pair),
            'urls' => [
                'https://api.binance.com/api/v3/ticker/price?symbol=' . rawurlencode($pair),
                'https://api.binance.us/api/v3/ticker/price?symbol=' . rawurlencode($pair),
            ],
            'sources' => ['Binance vía CCXT', 'Binance.US vía CCXT'],
        ];
    }
    if (preg_match('/^[A-Z0-9.^=-]{1,16}$/', $symbol) === 1) {
        return [
            'kind' => 'yahoo',
            'symbol' => $symbol,
            'source' => 'Yahoo Finance vía yfinance',
            'url' => 'https://query1.finance.yahoo.com/v8/finance/chart/' . rawurlencode($symbol) . '?interval=1d&range=5d',
        ];
    }
    return null;
}

function ninjatrader8ReadPrice(string $kind, string $body): ?float
{
    $data = json_decode($body, true);
    if (!is_array($data)) return null;
    if ($kind === 'ccxt') {
        return isset($data['price']) && is_numeric($data['price']) ? (float)$data['price'] : null;
    }
    $price = $data['chart']['result'][0]['meta']['regularMarketPrice'] ?? null;
    return is_numeric($price) ? (float)$price : null;
}

function ninjatrader8HttpGet(string $url): ?string
{
    $context = stream_context_create([
        'http' => [
            'timeout' => 4,
            'ignore_errors' => true,
            'header' => "Accept: application/json\r\nUser-Agent: HashcodCodespace/ninjatrader8\r\n",
        ],
    ]);
    $body = @file_get_contents($url, false, $context);
    if (is_string($body) && $body !== '') return $body;
    if (!function_exists('proc_open')) return null;
    $file = tempnam(sys_get_temp_dir(), 'nt8');
    if ($file === false) return null;
    $proc = proc_open(
        ['curl', '-fsS', '--max-time', '4', '--max-redirs', '0', '-A', 'HashcodCodespace/ninjatrader8', '-o', $file, $url],
        [1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes
    );
    if (!is_resource($proc)) {
        @unlink($file);
        return null;
    }
    fclose($pipes[1]);
    fclose($pipes[2]);
    $code = proc_close($proc);
    $text = $code === 0 ? (string)file_get_contents($file) : '';
    @unlink($file);
    return $text !== '' ? $text : null;
}

function ninjatrader8FormatSize(int $bytes): string
{
    if ($bytes >= 1024) {
        return number_format($bytes / 1024, 1, '.', '') . ' KB';
    }
    return $bytes . ' B';
}

function ninjatrader8ScriptCatalog(): array
{
    $manifest = ninjatrader8Manifest();
    if ($manifest !== null && !empty($manifest['scripts'])) {
        $items = [];
        foreach ($manifest['scripts'] as $entry) {
            if (!is_array($entry) || !is_string($entry['file'] ?? null)) continue;
            $items[] = [
                'file' => $entry['file'],
                'name' => (string)($entry['name'] ?? $entry['file']),
                'about' => (string)($entry['about'] ?? ''),
                'category' => (string)($entry['category'] ?? 'base_rcc'),
                'categoryLabel' => (string)($entry['category_label'] ?? 'Solo gráfico'),
                'featured' => !empty($entry['featured']),
                'isOverlay' => isset($entry['is_overlay']) ? (bool)$entry['is_overlay'] : true,
                'tags' => is_array($entry['tags'] ?? null) ? array_values($entry['tags']) : [],
                'lines' => (int)($entry['lines'] ?? 0),
                'sizeLabel' => (string)($entry['size_label'] ?? ''),
            ];
        }
        return $items;
    }

    $entries = array_merge(
        [[
            'file' => 'TraderAssistant.cs',
            'name' => 'Trader Assistant',
            'about' => 'Consola de riesgo sobre el gráfico: tamaño por porcentaje o fijo, stop, objetivo OCO, break even, trailing, límite diario, copytrading y diario CSV.',
            'featured' => true,
        ]],
        array_map(static function (array $script): array {
            $script['featured'] = false;
            return $script;
        }, ninjatrader8ExtraScripts())
    );

    $catalog = [];
    foreach ($entries as $entry) {
        $path = __DIR__ . '/ninjatrader8/' . $entry['file'];
        $raw = is_file($path) ? (string)file_get_contents($path) : '';
        $lines = $raw === '' ? 0 : (substr_count($raw, "\n") + (str_ends_with($raw, "\n") ? 0 : 1));
        $bytes = is_file($path) ? (int)filesize($path) : 0;
        $catalog[] = [
            'file' => $entry['file'],
            'name' => $entry['name'],
            'about' => $entry['about'],
            'category' => $entry['featured'] ? 'core' : 'base_rcc',
            'categoryLabel' => $entry['featured'] ? 'Panel principal' : 'Base RCC',
            'featured' => (bool)$entry['featured'],
            'isOverlay' => true,
            'tags' => [],
            'lines' => $lines,
            'sizeLabel' => ninjatrader8FormatSize($bytes),
        ];
    }
    return $catalog;
}

function ninjatrader8Categories(): array
{
    $manifest = ninjatrader8Manifest();
    if ($manifest !== null && isset($manifest['categories']) && is_array($manifest['categories'])) {
        return $manifest['categories'];
    }
    return [
        ['key' => 'core', 'label' => 'Panel principal', 'count' => 1],
        ['key' => 'base_rcc', 'label' => 'Base RCC', 'count' => 3],
    ];
}

function ninjatrader8FormatBarsPayload(array $bars): array
{
    return array_map(static function (array $bar): array {
        $code = (string)($bar['code'] ?? '');
        $lineCount = $code === '' ? 0 : count(preg_split('/\r?\n/', $code) ?: []);
        return [
            'n' => (string)$bar['n'],
            'title' => (string)$bar['title'],
            'about' => (string)$bar['about'],
            'code' => $code,
            'lineCount' => $lineCount,
        ];
    }, $bars);
}

function ninjatrader8BarsPayload(): array
{
    $source = is_file(ninjatrader8SourcePath()) ? (string)file_get_contents(ninjatrader8SourcePath()) : '';
    return ninjatrader8FormatBarsPayload(ninjatrader8Bars($source));
}

function ninjatrader8PropGuardBarsPayload(): array
{
    $source = is_file(ninjatrader8PropGuardPath()) ? (string)file_get_contents(ninjatrader8PropGuardPath()) : '';
    return ninjatrader8FormatBarsPayload(ninjatrader8Bars($source, ninjatrader8PropGuardAboutMap()));
}

function ninjatrader8V2BarsPayload(): array
{
    $source = is_file(ninjatrader8V2Path()) ? (string)file_get_contents(ninjatrader8V2Path()) : '';
    return ninjatrader8FormatBarsPayload(ninjatrader8Bars($source, ninjatrader8V2AboutMap()));
}

function ninjatrader8PageHtml(): string
{
    $source = is_file(ninjatrader8SourcePath()) ? (string)file_get_contents(ninjatrader8SourcePath()) : '';
    $bars = ninjatrader8Bars($source);
    $barsCount = count($bars);
    $pgSource = is_file(ninjatrader8PropGuardPath()) ? (string)file_get_contents(ninjatrader8PropGuardPath()) : '';
    $pgBars = ninjatrader8Bars($pgSource, ninjatrader8PropGuardAboutMap());
    $pgBarsCount = count($pgBars);
    $v2Source = is_file(ninjatrader8V2Path()) ? (string)file_get_contents(ninjatrader8V2Path()) : '';
    $v2Bars = ninjatrader8Bars($v2Source, ninjatrader8V2AboutMap());
    $v2BarsCount = count($v2Bars);
    $v2WhatsappEsc = htmlspecialchars(ninjatrader8V2WhatsappUrl(), ENT_QUOTES, 'UTF-8');
    $shadowUnlocked = ninjatrader8IsShadowUnlocked();
    $whatsappUrl = ninjatrader8ShadowWhatsappUrl();
    $pgWhatsappUrl = ninjatrader8PropGuardWhatsappUrl();
    $scripts = ninjatrader8ScriptCatalog();
    $categories = ninjatrader8Categories();
    $manifest = ninjatrader8Manifest();
    $libraryCount = (int)($manifest['library_scripts'] ?? max(0, count($scripts) - 6));
    $scriptsJson = htmlspecialchars(
        (string)json_encode($scripts, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ENT_QUOTES,
        'UTF-8'
    );
    $categoriesJson = htmlspecialchars(
        (string)json_encode($categories, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ENT_QUOTES,
        'UTF-8'
    );
    $cspNonce = htmlspecialchars(
        function_exists('securityCspNonce') ? (string)securityCspNonce() : '',
        ENT_QUOTES,
        'UTF-8'
    );
    $whatsappEsc = htmlspecialchars($whatsappUrl, ENT_QUOTES, 'UTF-8');
    $pgWhatsappEsc = htmlspecialchars($pgWhatsappUrl, ENT_QUOTES, 'UTF-8');
    $mark = '<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 300 300" aria-hidden="true"><!-- Icon from Material Icon Theme by Material Extensions - https://github.com/material-extensions/vscode-material-icon-theme/blob/main/LICENSE --><path fill="currentColor" d="m196.19 75.562l-51.846 51.561l30.766 30.766l21.08-21.08l59.252 59.537l30.481-30.766zm-61.246 60.961l-30.481-30.481l-78.053 78.053l-11.964 11.964l30.766 30.766l11.964-12.249l39.596-39.312l7.691-7.691l30.481 30.48l28.772 28.773l30.766-30.766l-28.772-28.772z"/></svg>';
    $padlockIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><!-- Icon from Charm Icons by Jay Newey - https://github.com/jaynewey/charm-icons/blob/main/LICENSE --><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><rect width="10.5" height="7.5" x="2.75" y="6.75"/><path d="m4.75 6.25s-1-4.5 3.25-4.5 3.25 4.5 3.25 4.5"/></g></svg>';
    $whatsappIcon = '<svg class="nt8-whatsapp-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="#eceff1" d="m20.52 3.449c-2.28-2.204-5.28-3.449-8.475-3.449-9.17 0-14.928 9.935-10.349 17.838l-1.696 6.162 6.335-1.652c2.76 1.491 5.021 1.359 5.716 1.447 10.633 0 15.926-12.864 8.454-20.307z"/><path fill="#4caf50" d="m12.067 21.751-.006-.001h-.016c-3.182 0-5.215-1.507-5.415-1.594l-3.75.975 1.005-3.645-.239-.375c-.99-1.576-1.516-3.391-1.516-5.26 0-8.793 10.745-13.19 16.963-6.975 6.203 6.15 1.848 16.875-7.026 16.875z"/><path fill="#fafafa" d="m17.507 14.307-.009.075c-.301-.15-1.767-.867-2.04-.966-.613-.227-.44-.036-1.617 1.312-.175.195-.349.21-.646.075-.3-.15-1.263-.465-2.403-1.485-.888-.795-1.484-1.77-1.66-2.07-.293-.506.32-.578.878-1.634.1-.21.049-.375-.025-.524-.075-.15-.672-1.62-.922-2.206-.24-.584-.487-.51-.672-.51-.576-.05-.997-.042-1.368.344-1.614 1.774-1.207 3.604.174 5.55 2.714 3.552 4.16 4.206 6.804 5.114.714.227 1.365.195 1.88.121.574-.091 1.767-.721 2.016-1.426.255-.705.255-1.29.18-1.425-.074-.135-.27-.21-.57-.345z"/></svg>';
    $html = '<!doctype html><html lang="es" data-theme="light"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<meta name="theme-color" content="#ffffff">'
        . '<meta name="robots" content="noindex, nofollow">'
        . '<link rel="icon" type="image/svg+xml" href="/favicon-tab.svg">'
        . '<title>Scriptscode&gt; · NinjaTrader 8</title>'
        . '<link rel="preconnect" href="https://fonts.googleapis.com">'
        . '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
        . '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap">'
        . '<link rel="stylesheet" href="/ninjatrader8/panel.css?v=25">'
        . '</head><body><main id="nt8-root" data-csp-nonce="' . $cspNonce . '" data-nt8-scripts="' . $scriptsJson . '" data-nt8-categories="' . $categoriesJson . '" data-nt8-shadow-unlocked="' . ($shadowUnlocked ? '1' : '0') . '" data-nt8-bars-count="' . $barsCount . '" data-nt8-propguard-bars-count="' . $pgBarsCount . '" data-nt8-v2-bars-count="' . $v2BarsCount . '" data-nt8-v2-whatsapp-url="' . $v2WhatsappEsc . '" data-nt8-whatsapp-url="' . $whatsappEsc . '" data-nt8-propguard-whatsapp-url="' . $pgWhatsappEsc . '"><div class="nt8-shell">';
    $marketClockIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><!-- Icon from Majesticons by Gerrit Halfmann - https://github.com/halfmage/majesticons/blob/main/LICENSE --><path fill="currentColor" fill-rule="evenodd" d="M2 12C2 6.477 6.477 2 12 2s10 4.477 10 10s-4.477 10-10 10S2 17.523 2 12m11-5a1 1 0 1 0-2 0v3.764a3 3 0 0 0 1.658 2.683l2.895 1.447a1 1 0 1 0 .894-1.788l-2.894-1.448a1 1 0 0 1-.553-.894z" clip-rule="evenodd"/></svg>';
    $manualIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><!-- Icon from Vadivam by Praveen Juge - https://github.com/praveenjuge/vadivam/blob/main/LICENSE --><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 18c0 2.4.352 4-1.598 4H5.75c-.413 0-.75-.373-.75-.833V5.556C5 3 5.7 2 8.2 2h9.2c1.236 0 1.6.486 1.6 1.778V16.3c0 1.106-.282 1.584-1 1.7H7.25C5.925 18 5 19.25 5 20.5"/></svg>';
    $html .= '<div class="nt8-topbar"><div class="nt8-crumb"><span class="nt8-crumb-dot" aria-hidden="true"></span><span class="nt8-crumb-host">hashcodcodespace.dev</span><span class="nt8-crumb-sep" aria-hidden="true">/</span><span class="nt8-crumb-route">ninjatrader8</span></div>'
        . '<div class="nt8-topbar-actions"><span class="nt8-status-pill">' . count($scripts) . ' scripts C# · Serde validated</span>'
        . '<a id="open-market-hours" href="#nt8-markets" class="nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger nt8-markets-trigger" aria-label="Ver horarios en vivo de todos los mercados y cuenta regresiva por apertura de vela">' . $marketClockIcon . '<span>Mercados</span></a>'
        . '<a id="open-manual" href="#nt8-manual" class="nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger" aria-label="Abrir manual de instalación en NinjaTrader 8">' . $manualIcon . '<span>Manual</span></a>'
        . ninjatrader8ProfilePickerHtml()
        . '</div></div>';
    $platformStrip = '<div class="nt8-platform-strip" role="list" aria-label="Plataformas y mercados compatibles">'
        . '<span role="listitem" class="nt8-platform-pill" data-platform="ninjatrader8"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="nt8-plat-svg"><rect x="1.5" y="1.5" width="21" height="21" rx="5.5" fill="#FF5A1F"/><path d="M7 17.2V6.8h2.6l5.2 6.8V6.8H17v10.4h-2.5l-5.2-6.8v6.8H7Z" fill="#FFFFFF"/></svg><span class="nt8-platform-name">NinjaTrader 8</span></span>'
        . '<span class="nt8-platform-plus" aria-hidden="true">+</span>'
        . '<span role="listitem" class="nt8-platform-pill" data-platform="tradingview"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="nt8-plat-svg"><path fill="currentColor" d="M15.8654 8.2789c0 1.3541-1.0978 2.4519-2.452 2.4519-1.354 0-2.4519-1.0978-2.4519-2.452 0-1.354 1.0978-2.4518 2.452-2.4518 1.3541 0 2.4519 1.0977 2.4519 2.4519zM9.75 6H0v4.9038h4.8462v7.2692H9.75Zm8.5962 0H24l-5.1058 12.173h-5.6538z"/></svg><span class="nt8-platform-name">TradingView</span></span>'
        . '<span class="nt8-platform-plus" aria-hidden="true">+</span>'
        . '<span role="listitem" class="nt8-platform-pill" data-platform="metatrader5"><svg viewBox="0 0 48 48" width="21" height="21" fill="none" aria-hidden="true" class="nt8-plat-svg"><circle cx="24" cy="26.158" r="8.28" stroke="#F59E0B" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="9.597" r="4.3" stroke="#2563EB" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9.658" cy="34.439" r="4.3" stroke="#16A34A" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="38.342" cy="34.439" r="4.3" stroke="#0EA5E9" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><path stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" d="M21.244 29.9c.621.52 1.224.758 2.73.758h.26a2.523 2.523 0 0 0 2.522-2.523 2.523 2.523 0 0 0-2.523-2.523h-2.99v-3.954h5.513"/></svg><span class="nt8-platform-name">MetaTrader 5</span></span>'
        . '<span class="nt8-platform-plus" aria-hidden="true">+</span>'
        . '<span role="listitem" class="nt8-platform-pill" data-platform="forex"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="nt8-plat-svg"><rect x="1.5" y="1.5" width="21" height="21" rx="5.5" fill="#059669"/><path d="M6.2 15.8V8.2h5.1v1.7H8.1v1.4h2.7v1.6H8.1v2.9H6.2Zm6.3 0 2.3-3.9-2.2-3.7h2.1l1.2 2.3 1.2-2.3h2.1l-2.2 3.7 2.3 3.9h-2.2l-1.2-2.4-1.3 2.4h-2.1Z" fill="#FFFFFF"/></svg><span class="nt8-platform-name">Forex</span></span>'
        . '</div>';
    $html .= '<header class="nt8-card nt8-hero"><div class="nt8-hero-top"><div class="nt8-hero-brand"><div class="nt8-mark">' . $mark . '</div><div>'
        . '<p class="nt8-kicker">NinjaTrader 8 · ' . count($scripts) . ' Scripts C#</p><h1 class="nt8-h1">Scriptscode&gt;</h1></div></div>'
        . $platformStrip . '</div>'
        . '<p class="nt8-lead">Entras tú. Trader Assistant calcula los contratos, stop, OCO y límite diario, mientras PropGuardShield blinda tu Trailing Drawdown, psicología (Cooldown anti-revenge), consistencia y noticias; además dispones de ' . $libraryCount . ' indicadores profesionales adicionales organizados en 10 categorías y validados con Serde.</p>'
        . '<ol class="nt8-steps"><li class="nt8-step"><span class="nt8-step-num">01 · INSTALAR</span><p>Copia el archivo en <code>Documentos\NinjaTrader 8\bin\Custom\Indicators\</code></p></li>'
        . '<li class="nt8-step"><span class="nt8-step-num">02 · COMPILAR</span><p>En el NinjaScript Editor pulsa <strong>Compile (F5)</strong>.</p></li>'
        . '<li class="nt8-step"><span class="nt8-step-num">03 · SIMULACIÓN</span><p>En el gráfico: <strong>Indicators → Trader Assistant</strong>, <strong>PropGuardShield</strong> o cualquiera de los indicadores RCC. Empieza en simulación.</p></li></ol></header>';
    $html .= '<details id="nt8-markets" class="nt8-card nt8-manual-fallback"><summary><strong>Horas de todos los mercados y apertura de velas</strong></summary>'
        . '<p>Horarios oficiales con cuenta regresiva por apertura de vela (1m, 3m, 5m, 15m, 30m, 1H, 4H, 1D):</p>'
        . '<ul><li><strong>Futuros CME / NinjaTrader 8 (Globex):</strong> Dom 18:00 – Vie 17:00 ET (pausa diaria 17:00–18:00 ET).</li>'
        . '<li><strong>Nueva York (NYSE / NASDAQ):</strong> Lun–Vie 09:30 – 16:00 ET (Pre-market 04:00 · After-hours 20:00).</li>'
        . '<li><strong>Londres (LSE):</strong> Lun–Vie 08:00 – 16:30 UK · <strong>Frankfurt (XETRA):</strong> 09:00 – 17:30 CET.</li>'
        . '<li><strong>Tokio (TSE):</strong> Lun–Vie 09:00 – 15:30 JST (pausa 11:30–12:30) · <strong>Sídney (ASX):</strong> 10:00 – 16:00 SYD.</li>'
        . '<li><strong>Forex:</strong> Sesiones Sídney, Tokio, Londres, Nueva York y solapamiento Londres–NY (08:00–12:00 ET).</li>'
        . '<li><strong>Cripto (BTC/ETH/USDT):</strong> Abierto 24/7 (velas ancladas a 00:00 UTC).</li></ul></details>';
    $html .= '<details id="nt8-manual" class="nt8-card nt8-manual-fallback"><summary><strong>Manual: cómo pegar los scripts en NinjaTrader 8</strong></summary>'
        . '<p>Todos los scripts se pegan en <strong>Indicators (Indicadores)</strong>, nunca en <strong>Strategies (Estrategias)</strong>.</p>'
        . '<ol><li>Abre <strong>Control Center → New → NinjaScript Editor</strong>.</li>'
        . '<li>Haz clic derecho en <strong>Indicators</strong> → <strong>New Indicator...</strong> y pon el nombre exacto de la clase (por ejemplo <code>TraderAssistant</code>, <code>PropGuardShield</code> o <code>RccSuperTrend</code>).</li>'
        . '<li>Pulsa <code>Ctrl + A</code>, borra la plantilla, pega el código y pulsa <strong>F5</strong> (Compile). También puedes guardar el <code>.cs</code> en <code>Documentos\NinjaTrader 8\bin\Custom\Indicators\</code> y pulsar <strong>F5</strong>.</li>'
        . '<li>En el gráfico: clic derecho → <strong>Indicators...</strong> (<code>Ctrl + I</code>) → selecciona <strong>Trader Assistant</strong> o <strong>PropGuardShield</strong> → <strong>Add → OK</strong> (prueba en <strong>Sim101</strong>).</li></ol></details>';
    $html .= '<section class="nt8-section" aria-label="Scripts para el gráfico"><div class="nt8-section-head"><div><p class="nt8-eyebrow">Scripts NinjaScript · RepoCard</p><h2 class="nt8-h2">Indicadores listos para el gráfico (' . count($scripts) . ')</h2>'
        . '<p class="nt8-section-sub">Se guardan en la misma carpeta Indicators y se compilan con el mismo F5. Los indicadores auxiliares solo dibujan y no envían órdenes.</p></div></div><div class="nt8-repo-grid scripts">';
    foreach (array_slice($scripts, 0, 12) as $script) {
        $isFeatured = !empty($script['featured']);
        $isPropGuard = ($script['file'] ?? '') === 'PropGuardShield.cs';
        $isV2 = ($script['file'] ?? '') === 'TraderAssistantV2.cs';
        $isLockedCard = ninjatrader8IsLockedFile((string)($script['file'] ?? '')) && !$shadowUnlocked;
        $href = '/ninjatrader8/' . rawurlencode($script['file']);
        $variant = $isFeatured ? 'default' : 'outline';
        $badge = $isFeatured ? 'Panel principal' : ($script['categoryLabel'] ?? 'Solo gráfico');
        $badgeClass = $isFeatured ? 'nt8-repo-badge nt8-repo-badge--solid' : 'nt8-repo-badge';
        $copyId = ($script['file'] ?? '') === 'TraderAssistant.cs'
            ? ' id="copy-file"'
            : ($isPropGuard ? ' id="copy-propguard"' : ($isV2 ? ' id="copy-v2"' : ''));
        $copyAria = ($script['file'] ?? '') === 'TraderAssistant.cs'
            ? ' aria-label="Copiar para NinjaTrader"'
            : ' aria-label="Copiar ' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') . '"';
        $copyAttrs = $isFeatured
            ? $copyId . $copyAria . ' class="nt8-btn nt8-btn--primary nt8-btn--sm"' . ($isLockedCard ? ' data-locked="1"' : '')
            : ' class="nt8-btn nt8-btn--outline nt8-btn--sm"';
        $downloadTag = $isLockedCard
            ? '<button type="button" class="nt8-btn nt8-btn--outline nt8-btn--sm" data-locked="1" aria-label="Desbloquear para descargar ' . htmlspecialchars($script['file'], ENT_QUOTES, 'UTF-8') . '">Descargar</button>'
            : '<a class="nt8-btn nt8-btn--outline nt8-btn--sm" href="' . htmlspecialchars($href, ENT_QUOTES, 'UTF-8') . '" download="' . htmlspecialchars($script['file'], ENT_QUOTES, 'UTF-8') . '">Descargar</a>';
        $cardWaUrl = $isPropGuard ? $pgWhatsappEsc : ($isV2 ? $v2WhatsappEsc : $whatsappEsc);
        $waId = $isPropGuard ? 'propguard-whatsapp-btn' : ($isV2 ? 'v2-whatsapp-btn' : 'shadow-whatsapp-btn');
        $lockId = $isPropGuard ? 'propguard-lock-btn' : ($isV2 ? 'v2-lock-btn' : 'shadow-lock-btn');
        $endControls = $isFeatured
            ? '<div class="nt8-repo-actions-end">'
                . '<a id="' . $waId . '" class="nt8-icon-btn nt8-whatsapp-btn" href="' . $cardWaUrl . '" target="_blank" rel="noopener noreferrer" aria-label="Solicitar código de ' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') . ' por WhatsApp" title="Solicitar código por WhatsApp">' . $whatsappIcon . '</a>'
                . '<button id="' . $lockId . '" type="button" class="nt8-icon-btn nt8-lock-btn ' . ($shadowUnlocked ? 'is-unlocked' : 'is-locked') . '" aria-label="' . ($shadowUnlocked ? 'Bloquear ' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') : 'Desbloquear ' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') . ' con código') . '" title="' . ($shadowUnlocked ? 'Desbloqueado · clic para bloquear' : 'Bloqueado · clic para ingresar código') . '">' . $padlockIcon . '</button>'
                . '</div>'
            : '';
        $html .= '<article class="nt8-repo-card nt8-repo-card--' . $variant . '">'
            . '<div class="nt8-repo-top"><div class="nt8-repo-path"><span class="nt8-repo-owner">ninjatrader8</span><span class="nt8-repo-slash">/</span><span class="nt8-repo-name">'
            . htmlspecialchars($script['file'], ENT_QUOTES, 'UTF-8') . '</span></div><span class="' . $badgeClass . '">' . htmlspecialchars($badge, ENT_QUOTES, 'UTF-8') . '</span></div>'
            . '<div class="nt8-repo-body"><h3 class="nt8-repo-title">' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') . '</h3><p class="nt8-repo-desc">'
            . htmlspecialchars($script['about'], ENT_QUOTES, 'UTF-8') . '</p></div>'
            . '<div class="nt8-repo-footer"><div class="nt8-repo-stats"><span class="nt8-repo-stat"><span class="nt8-lang-dot"></span>C#</span><span class="nt8-repo-stat">'
            . htmlspecialchars((string)$script['lines'] . ' líneas', ENT_QUOTES, 'UTF-8') . '</span><span class="nt8-repo-stat">'
            . htmlspecialchars($script['sizeLabel'], ENT_QUOTES, 'UTF-8') . '</span></div>'
            . '<div class="nt8-repo-actions' . ($isFeatured ? ' nt8-repo-actions--featured' : '') . '"><button' . $copyAttrs . ' type="button" data-copy-file="'
            . htmlspecialchars($href, ENT_QUOTES, 'UTF-8') . '">Copiar</button>' . $downloadTag . $endControls . '</div></div></article>';
    }
    $html .= '</div></section>';
    $html .= '<section class="nt8-card nt8-calc-section" aria-label="Proyección"><form id="calc" class="nt8-calc-grid">'
        . '<div class="nt8-calc-inputs"><div class="nt8-mode-bar mode"><button class="nt8-segmented-btn is-active" type="button" data-mode="risk" aria-pressed="true">Riesgo por porcentaje</button><button class="nt8-segmented-btn" type="button" data-mode="fixed" aria-pressed="false">Cantidad fija</button></div>'
        . '<div class="nt8-fields fields">'
        . '<label class="nt8-field"><span>Saldo</span><input name="balance" inputmode="decimal" value="50000"></label>'
        . '<label class="nt8-field"><span>Riesgo %</span><input name="risk" inputmode="decimal" value="0.50"></label>'
        . '<label class="nt8-field"><span>Cantidad</span><input name="qty" inputmode="numeric" value="1"></label>'
        . '<label class="nt8-field"><span>Stop (puntos)</span><input name="stop" inputmode="numeric" value="20"></label>'
        . '<label class="nt8-field"><span>Valor del punto</span><input name="point" inputmode="decimal" value="2"></label>'
        . '<label class="nt8-field"><span>Objetivo R:R</span><input name="rr" inputmode="decimal" value="2"></label>'
        . '<label class="nt8-field"><span>Máximo por orden</span><input name="maxOrder" inputmode="numeric" value="5"></label>'
        . '<label class="nt8-field"><span>Pérdida máxima</span><input name="maxLoss" inputmode="decimal" value="500"></label>'
        . '<label class="nt8-field"><span>Precio de ejemplo</span><input name="price" inputmode="decimal" value="21000"></label>'
        . '<label class="nt8-field"><span>Máximo en posición</span><input name="maxPos" inputmode="numeric" value="10"></label>'
        . '</div><div class="nt8-quote-row quote-row"><label class="nt8-field"><span>Símbolo</span><input name="symbol" value="ES=F" autocomplete="off" spellcheck="false"></label>'
        . '<button class="nt8-btn nt8-btn--primary nt8-btn--md" type="button" id="quote">Ver precio</button></div><p id="quote-status" aria-live="polite">ES=F usa Yahoo Finance. BTC/USDT usa el ticker público de Binance.</p></div>'
        . '<div class="nt8-result-panel result"><p class="nt8-figure" id="projection">—</p><p id="notes" class="nt8-notes"></p>'
        . '<div class="nt8-prices prices" id="prices"><div class="nt8-price-cell"><span>Entrada</span><b data-entry>—</b></div><div class="nt8-price-cell nt8-price-cell--stop"><span>Stop</span><b data-stop>—</b></div><div class="nt8-price-cell nt8-price-cell--target"><span>Objetivo</span><b data-target>—</b></div></div>'
        . '<p class="nt8-manual-hint">Ejemplo del manual: saldo $50,000, riesgo 0,50 %, stop de 20 puntos y el punto vale $2. El tope por orden deja la cantidad en 5.</p></div></form></section>';
    $html .= '<section class="nt8-card nt8-bars-section" aria-label="Código del indicador">';
    if ($shadowUnlocked) {
        $html .= '<div class="nt8-accordion" data-bars-script="TraderAssistant.cs">';
        foreach ($bars as $bar) {
            $html .= '<details class="bar" data-script="TraderAssistant.cs"><summary><span class="index">' . htmlspecialchars($bar['n'], ENT_QUOTES, 'UTF-8') . '</span><span><strong>'
                . htmlspecialchars($bar['title'], ENT_QUOTES, 'UTF-8') . '</strong><span class="about">'
                . htmlspecialchars($bar['about'], ENT_QUOTES, 'UTF-8') . '</span></span></summary><pre>'
                . htmlspecialchars($bar['code'], ENT_QUOTES, 'UTF-8') . '</pre><div class="bar-tools"><button type="button" data-copy-block>Copiar bloque</button></div></details>';
        }
        $html .= '</div><div class="nt8-accordion" data-bars-script="PropGuardShield.cs" hidden>';
        foreach ($pgBars as $bar) {
            $html .= '<details class="bar-pg" data-script="PropGuardShield.cs"><summary><span class="index">' . htmlspecialchars($bar['n'], ENT_QUOTES, 'UTF-8') . '</span><span><strong>'
                . htmlspecialchars($bar['title'], ENT_QUOTES, 'UTF-8') . '</strong><span class="about">'
                . htmlspecialchars($bar['about'], ENT_QUOTES, 'UTF-8') . '</span></span></summary><pre>'
                . htmlspecialchars($bar['code'], ENT_QUOTES, 'UTF-8') . '</pre><div class="bar-tools"><button type="button" data-copy-block>Copiar bloque</button></div></details>';
        }
        $html .= '</div><div class="nt8-accordion" data-bars-script="TraderAssistantV2.cs" hidden>';
        foreach ($v2Bars as $bar) {
            $html .= '<details class="bar-v2" data-script="TraderAssistantV2.cs"><summary><span class="index">' . htmlspecialchars($bar['n'], ENT_QUOTES, 'UTF-8') . '</span><span><strong>'
                . htmlspecialchars($bar['title'], ENT_QUOTES, 'UTF-8') . '</strong><span class="about">'
                . htmlspecialchars($bar['about'], ENT_QUOTES, 'UTF-8') . '</span></span></summary><pre>'
                . htmlspecialchars($bar['code'], ENT_QUOTES, 'UTF-8') . '</pre><div class="bar-tools"><button type="button" data-copy-block>Copiar bloque</button></div></details>';
        }
        $html .= '</div>';
    } else {
        $html .= '<div class="nt8-bars-locked" id="nt8-bars-locked"><p><strong>Trader Assistant, Trader Assistant V2 y PropGuardShield (' . $barsCount . ' barras) están bloqueados.</strong> Ingresa el código de acceso con el candado o solicítalo por <a href="' . $whatsappEsc . '" target="_blank" rel="noopener noreferrer">WhatsApp</a>.</p></div>';
    }
    $html .= '</section>';
    $html .= '<section class="nt8-notice"><p>Operar futuros, forex o cripto puede hacerte perder más que el margen. Trader Assistant y PropGuardShield no dicen cuándo entrar y no garantizan una pérdida máxima: un hueco de precio puede saltarse el stop. Prueba en simulación. Las órdenes salen solo dentro de tu NinjaTrader, no desde esta página.</p></section>';
    $html .= '<footer class="nt8-footer" aria-label="Información legal y referencias">'
        . '<div class="nt8-legal-card" id="nt8-legal-info">'
        . '<div class="nt8-legal-head"><div><p class="nt8-eyebrow">Información legal</p>'
        . '<p class="nt8-legal-brand">Plataforma creada por <strong>hashcodcodespace.dev</strong>, marca de <strong>DIKTATCART</strong>.</p></div>'
        . '<span class="nt8-legal-country">República Dominicana</span></div>'
        . '<div class="nt8-legal-grid">'
        . '<div class="nt8-legal-item"><span class="nt8-legal-label">DGII · RNC</span><strong class="nt8-legal-value">402-0936929-3</strong>'
        . '<span class="nt8-legal-meta">Contribuyente Activo · Cert. C0426011487298 · Diseño y Desarrollo de Software</span>'
        . '<a class="nt8-legal-link" href="/legal/rnc.pdf" target="_blank" rel="noopener noreferrer">Ver certificado RNC (PDF)</a></div>'
        . '<div class="nt8-legal-item"><span class="nt8-legal-label">Cámara de Comercio · Registro Mercantil</span><strong class="nt8-legal-value">No. 3323LV-PF · DIKTATCART</strong>'
        . '<span class="nt8-legal-meta">Cámara de Comercio y Producción de La Vega · ONAPI Nombre Comercial 925063 · Marca Mixta HASHCOD 336973 (Clase 42)</span>'
        . '<a class="nt8-legal-link" href="/legal/mercantil.pdf" target="_blank" rel="noopener noreferrer">Ver Registro Mercantil (PDF)</a></div>'
        . '</div>'
        . '<p class="nt8-legal-holder">Titular: Emil Enmanuel Pieter Mora · <a href="/legal/onapi.pdf" target="_blank" rel="noopener noreferrer">Certificado de Marca ONAPI (PDF)</a></p>'
        . '</div>'
        . '<p class="nt8-footer-credits">Precio de referencia: <a href="https://github.com/ranaroussi/yfinance" target="_blank" rel="noopener noreferrer">yfinance</a> (Apache-2.0) y <a href="https://github.com/ccxt/ccxt" target="_blank" rel="noopener noreferrer">CCXT</a> (MIT), solo lectura de tickers públicos. Catálogo tipado con <a href="https://github.com/serde-rs/serde" target="_blank" rel="noopener noreferrer">Serde</a> (MIT/Apache-2.0) e interfaz construida con Radix UI, Motion (Animate UI) y tarjetas estilo RepoCard.</p></footer>'
        . '</div></main><script src="/ninjatrader8/size.js?v=24"></script><script src="/ninjatrader8/panel.bundle.js?v=24"></script></body></html>';
    return $html;
}

function ninjatrader8ServeQuote(): void
{
    header('Content-Type: application/json; charset=utf-8');
    if (function_exists('securityRateAllowSliding')) {
        $rate = securityRateAllowSliding('nt8_quote', 30, 60);
        if (empty($rate['allowed'])) {
            http_response_code(429);
            echo json_encode(['ok' => false, 'error' => 'Demasiadas consultas. Espera un minuto.'], JSON_UNESCAPED_UNICODE);
            return;
        }
    }
    $plan = ninjatrader8QuotePlan((string)($_GET['symbol'] ?? ''));
    if ($plan === null) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Símbolo no válido. Usa ES=F o BTC/USDT.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    $urls = isset($plan['urls']) && is_array($plan['urls']) ? $plan['urls'] : [$plan['url']];
    $sources = isset($plan['sources']) && is_array($plan['sources']) ? $plan['sources'] : [$plan['source']];
    $price = null;
    $source = $plan['source'];
    foreach ($urls as $index => $url) {
        if (!is_string($url) || !str_starts_with($url, 'https://')) continue;
        $body = ninjatrader8HttpGet($url);
        $read = $body === null ? null : ninjatrader8ReadPrice($plan['kind'], $body);
        if ($read === null || $read <= 0) continue;
        $price = $read;
        $source = is_string($sources[$index] ?? null) ? $sources[$index] : $plan['source'];
        break;
    }
    if ($price === null) {
        http_response_code(502);
        echo json_encode(['ok' => false, 'error' => 'No hay precio para ese símbolo.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    echo json_encode([
        'ok' => true,
        'symbol' => $plan['symbol'],
        'price' => $price,
        'source' => $source,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function ninjatrader8ServeUnlock(): void
{
    header('Content-Type: application/json; charset=utf-8');
    if (!ninjatrader8SameOriginOk()) {
        http_response_code(403);
        echo json_encode(['ok' => false, 'unlocked' => false, 'error' => 'Origen no permitido.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    if (function_exists('securityRateAllowSliding')) {
        $rate = securityRateAllowSliding('nt8_shadow_unlock', 8, 60);
        if (empty($rate['allowed'])) {
            http_response_code(429);
            echo json_encode(['ok' => false, 'unlocked' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], JSON_UNESCAPED_UNICODE);
            return;
        }
    }
    $rawBody = (string)file_get_contents('php://input', false, null, 0, 2048);
    $decoded = json_decode($rawBody, true);
    $rawCode = is_array($decoded) && isset($decoded['code'])
        ? (string)$decoded['code']
        : (string)($_POST['code'] ?? '');
    $code = preg_replace('/\s+/', '', $rawCode);
    if (!is_string($code) || $code === '' || strlen($code) > 32) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'unlocked' => false, 'error' => 'Ingresa el código de 6 dígitos.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    $candidateHash = hash('sha256', 'nt8-shadow-lock-v1:' . $code);
    if (!hash_equals(ninjatrader8ShadowLockHash(), $candidateHash)) {
        http_response_code(403);
        echo json_encode(['ok' => false, 'unlocked' => false, 'error' => 'Código incorrecto. Solicítalo por WhatsApp si no lo tienes.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    ninjatrader8IssueUnlockCookie();
    http_response_code(200);
    echo json_encode([
        'ok' => true,
        'unlocked' => true,
        'bars' => ninjatrader8BarsPayload(),
        'propGuardBars' => ninjatrader8PropGuardBarsPayload(),
        'v2Bars' => ninjatrader8V2BarsPayload(),
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function ninjatrader8ServeLock(): void
{
    header('Content-Type: application/json; charset=utf-8');
    if (!ninjatrader8SameOriginOk()) {
        http_response_code(403);
        echo json_encode(['ok' => false, 'error' => 'Origen no permitido.'], JSON_UNESCAPED_UNICODE);
        return;
    }
    ninjatrader8ClearUnlockCookie();
    http_response_code(200);
    echo json_encode(['ok' => true, 'unlocked' => false], JSON_UNESCAPED_UNICODE);
}

function ninjatrader8ServeScriptJson(string $method): void
{
    header('Content-Type: application/json; charset=utf-8');
    $file = (string)($_GET['file'] ?? '');
    $path = ninjatrader8AllowedSource($file);
    if ($path === null) {
        http_response_code(404);
        if ($method !== 'HEAD') {
            echo json_encode(['ok' => false, 'error' => 'Script no encontrado.'], JSON_UNESCAPED_UNICODE);
        }
        return;
    }
    if (ninjatrader8IsLockedFile($file) && !ninjatrader8IsShadowUnlocked()) {
        http_response_code(403);
        if ($method !== 'HEAD') {
            $label = $file === 'PropGuardShield.cs' ? 'PropGuardShield' : ($file === 'TraderAssistantV2.cs' ? 'Trader Assistant V2' : 'Trader Assistant');
            echo json_encode([
                'ok' => false,
                'locked' => true,
                'error' => $label . ' está bloqueado. Ingresa el código para desbloquearlo.',
            ], JSON_UNESCAPED_UNICODE);
        }
        return;
    }
    http_response_code(200);
    if ($method !== 'HEAD') {
        echo json_encode([
            'ok' => true,
            'file' => $file,
            'code' => (string)file_get_contents($path),
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
}

function ninjatrader8ServeCatalogJson(string $method): void
{
    $path = ninjatrader8CatalogPath();
    if (!is_file($path)) {
        http_response_code(404);
        header('Content-Type: application/json; charset=utf-8');
        if ($method !== 'HEAD') echo '{"ok":false,"error":"Catálogo no disponible."}';
        return;
    }
    http_response_code(200);
    header('Content-Type: application/json; charset=utf-8');
    if (($_GET['download'] ?? '') === '1') {
        header('Content-Disposition: attachment; filename="ninjatrader8-scripts-catalog.json"');
    }
    if ($method !== 'HEAD') readfile($path);
}

function ninjatrader8ServeSource(string $method, string $path, string $file): void
{
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: inline; filename="' . $file . '"');
    if ($method !== 'HEAD') readfile($path);
}

function ninjatrader8Serve(): void
{
    $path = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    $path = preg_replace('#^/(?:l8|l8-codespace)(?=/|$)#i', '', is_string($path) ? $path : '/');
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex, nofollow');
    if ($path === '/ninjatrader8/unlock' || $path === '/ninjatrader8/lock') {
        if ($method !== 'POST') {
            http_response_code(405);
            header('Allow: POST');
            header('Content-Type: text/plain; charset=utf-8');
            echo "Method Not Allowed\n";
            return;
        }
        if ($path === '/ninjatrader8/unlock') {
            ninjatrader8ServeUnlock();
        } else {
            ninjatrader8ServeLock();
        }
        return;
    }
    if (!in_array($method, ['GET', 'HEAD'], true)) {
        http_response_code(405);
        header('Allow: GET, HEAD');
        header('Content-Type: text/plain; charset=utf-8');
        echo "Method Not Allowed\n";
        return;
    }
    if ($path === '/ninjatrader8/quote') {
        ninjatrader8ServeQuote();
        return;
    }
    if ($path === '/ninjatrader8/script') {
        ninjatrader8ServeScriptJson($method);
        return;
    }
    if ($path === '/ninjatrader8/scripts-catalog.json') {
        ninjatrader8ServeCatalogJson($method);
        return;
    }
    if (preg_match('#^/ninjatrader8/([A-Za-z0-9]+\.cs)$#', $path, $match) === 1) {
        $file = ninjatrader8AllowedSource($match[1]);
        if ($file === null) {
            http_response_code(404);
            header('Content-Type: text/plain; charset=utf-8');
            if ($method !== 'HEAD') echo "Not Found\n";
            return;
        }
        if (ninjatrader8IsLockedFile($match[1]) && !ninjatrader8IsShadowUnlocked()) {
            http_response_code(403);
            header('Content-Type: text/plain; charset=utf-8');
            if ($method !== 'HEAD') echo "Locked: unlock " . $match[1] . " with the access code.\n";
            return;
        }
        ninjatrader8ServeSource($method, $file, $match[1]);
        return;
    }
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    if ($method !== 'HEAD') echo ninjatrader8PageHtml();
}
