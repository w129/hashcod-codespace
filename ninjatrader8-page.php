<?php
/**
 * Risk Control Cash en /ninjatrader8.
 * El precio cripto usa el ticker público de Binance, el mismo que llama CCXT (MIT).
 * El precio de futuros y acciones usa el gráfico público de Yahoo Finance, el mismo origen que yfinance (Apache-2.0).
 * Esta página no envía órdenes.
 */

function ninjatrader8SourcePath(): string
{
    return __DIR__ . '/ninjatrader8/RiskControlCash.cs';
}

function ninjatrader8ExtraScripts(): array
{
    return [
        ['file' => 'RccPriorDay.cs', 'name' => 'RCC Día previo', 'about' => 'Dibuja el máximo, el mínimo y el cierre del día anterior.'],
        ['file' => 'RccApertura.cs', 'name' => 'RCC Apertura', 'about' => 'Dibuja el precio de apertura de la sesión.'],
        ['file' => 'RccContratos.cs', 'name' => 'RCC Contratos', 'about' => 'Escribe cuántos contratos caben en el riesgo, con el valor del punto del instrumento.'],
    ];
}

function ninjatrader8AllowedSource(string $file): ?string
{
    if (!preg_match('/^[A-Za-z0-9]+\.cs$/', $file)) return null;
    $allowed = ['RiskControlCash.cs' => true];
    foreach (ninjatrader8ExtraScripts() as $script) $allowed[$script['file']] = true;
    if (!isset($allowed[$file])) return null;
    $path = __DIR__ . '/ninjatrader8/' . $file;
    return is_file($path) ? $path : null;
}

function ninjatrader8Bars(string $source): array
{
    preg_match_all('/#region Barra (\d+) - ([^\r\n]+)\R(.*?)#endregion/s', $source, $matches, PREG_SET_ORDER);
    $about = [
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

function ninjatrader8PageHtml(): string
{
    $source = is_file(ninjatrader8SourcePath()) ? (string)file_get_contents(ninjatrader8SourcePath()) : '';
    $bars = ninjatrader8Bars($source);
    $mark = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="#1c1915" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 12.5l3 3 7-7"/></svg>';
    $html = '<!doctype html><html lang="es"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<meta name="theme-color" content="#efeae0">'
        . '<meta name="robots" content="noindex, nofollow">'
        . '<title>Risk Control Cash · NinjaTrader 8</title>'
        . '<link rel="preconnect" href="https://fonts.googleapis.com">'
        . '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
        . '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,560&family=IBM+Plex+Mono:wght@400;500&family=Outfit:wght@400;500;600&display=swap">'
        . '<link rel="stylesheet" href="/ninjatrader8/panel.css?v=2">'
        . '</head><body><main class="sheet">';
    $html .= '<header class="mast"><div class="mark">' . $mark . '</div><div>'
        . '<p class="kicker">NinjaTrader 8</p><h1>Risk Control Cash</h1>'
        . '<p class="lead">Entras tú. El indicador calcula los contratos, coloca el stop y el objetivo, y vigila el límite del día. El código de abajo es el archivo que se compila dentro de NinjaTrader.</p>'
        . '<div class="actions"><button class="primary" type="button" id="copy-file" data-copy-file="/ninjatrader8/RiskControlCash.cs">Copiar para NinjaTrader</button>'
        . '<a class="button" href="/ninjatrader8/RiskControlCash.cs" download="RiskControlCash.cs">Descargar RiskControlCash.cs</a></div>'
        . '</div></header>';
    $html .= '<ol class="steps"><li><span>01</span> Copia el archivo en Documentos\\NinjaTrader 8\\bin\\Custom\\Indicators\\</li>'
        . '<li><span>02</span> En el NinjaScript Editor pulsa Compile (F5).</li>'
        . '<li><span>03</span> En el gráfico: Indicators → Risk Control Cash. Empieza en simulación.</li></ol>';
    $html .= '<section class="calc" aria-label="Proyección"><form id="calc">'
        . '<div><div class="mode"><button type="button" data-mode="risk" aria-pressed="true">Riesgo por porcentaje</button><button type="button" data-mode="fixed" aria-pressed="false">Cantidad fija</button></div>'
        . '<div class="fields">'
        . '<label>Saldo<input name="balance" inputmode="decimal" value="50000"></label>'
        . '<label>Riesgo %<input name="risk" inputmode="decimal" value="0.50"></label>'
        . '<label>Cantidad<input name="qty" inputmode="numeric" value="1"></label>'
        . '<label>Stop (puntos)<input name="stop" inputmode="numeric" value="20"></label>'
        . '<label>Valor del punto<input name="point" inputmode="decimal" value="2"></label>'
        . '<label>Objetivo R:R<input name="rr" inputmode="decimal" value="2"></label>'
        . '<label>Máximo por orden<input name="maxOrder" inputmode="numeric" value="5"></label>'
        . '<label>Pérdida máxima<input name="maxLoss" inputmode="decimal" value="500"></label>'
        . '<label>Precio de ejemplo<input name="price" inputmode="decimal" value="21000"></label>'
        . '<label>Máximo en posición<input name="maxPos" inputmode="numeric" value="10"></label>'
        . '</div><div class="quote-row"><label>Símbolo<input name="symbol" value="ES=F" autocomplete="off" spellcheck="false"></label>'
        . '<button type="button" id="quote">Ver precio</button></div><p id="quote-status" aria-live="polite">ES=F usa Yahoo. BTC/USDT usa el ticker público de Binance.</p></div>'
        . '<div class="result"><p class="figure" id="projection">—</p><p id="notes"></p>'
        . '<div class="prices" id="prices"><div>Entrada<b data-entry>—</b></div><div>Stop<b data-stop>—</b></div><div>Objetivo<b data-target>—</b></div></div>'
        . '<p>Ejemplo del manual: saldo $50,000, riesgo 0,50 %, stop de 20 puntos y el punto vale $2. El tope por orden deja la cantidad en 5.</p></div></form></section>';
    $html .= '<section class="bars" aria-label="Código del indicador">';
    foreach ($bars as $bar) {
        $html .= '<details class="bar"><summary><span class="index">' . htmlspecialchars($bar['n'], ENT_QUOTES, 'UTF-8') . '</span><span><strong>'
            . htmlspecialchars($bar['title'], ENT_QUOTES, 'UTF-8') . '</strong><span class="about">'
            . htmlspecialchars($bar['about'], ENT_QUOTES, 'UTF-8') . '</span></span></summary><pre>'
            . htmlspecialchars($bar['code'], ENT_QUOTES, 'UTF-8') . '</pre><div class="bar-tools"><button type="button" data-copy-block>Copiar bloque</button></div></details>';
    }
    $html .= '</section><section class="more" aria-label="Más scripts"><h2>Más scripts para el gráfico</h2>'
        . '<p>Se guardan en la misma carpeta Indicators y se compilan con el mismo F5. Aparecen en Indicators con el nombre de la tarjeta. No envían órdenes.</p><div class="scripts">';
    foreach (ninjatrader8ExtraScripts() as $script) {
        $href = '/ninjatrader8/' . rawurlencode($script['file']);
        $html .= '<article class="script"><h3>' . htmlspecialchars($script['name'], ENT_QUOTES, 'UTF-8') . '</h3><p>'
            . htmlspecialchars($script['about'], ENT_QUOTES, 'UTF-8') . '</p><div class="actions"><button type="button" data-copy-file="'
            . htmlspecialchars($href, ENT_QUOTES, 'UTF-8') . '">Copiar</button><a class="button" href="'
            . htmlspecialchars($href, ENT_QUOTES, 'UTF-8') . '" download="' . htmlspecialchars($script['file'], ENT_QUOTES, 'UTF-8')
            . '">Descargar</a></div></article>';
    }
    $html .= '</div></section><section class="notice"><p>Operar futuros, forex o cripto puede hacerte perder más que el margen. Risk Control Cash no dice cuándo entrar y no garantiza una pérdida máxima: un hueco de precio puede saltarse el stop. Prueba en simulación. Las órdenes salen solo dentro de tu NinjaTrader, no desde esta página.</p></section>';
    $html .= '</main><footer>Precio: <a href="https://github.com/ranaroussi/yfinance">yfinance</a> (Apache-2.0) y <a href="https://github.com/ccxt/ccxt">CCXT</a> (MIT), solo lectura de tickers públicos. La interfaz toma el ritmo de las barras y el copiado de Animate UI, y el papel punteado de una libreta.</footer>'
        . '<script src="/ninjatrader8/size.js"></script><script src="/ninjatrader8/panel.js?v=2"></script></body></html>';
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
    if (preg_match('#^/ninjatrader8/([A-Za-z0-9]+\.cs)$#', $path, $match) === 1) {
        $file = ninjatrader8AllowedSource($match[1]);
        if ($file === null) {
            http_response_code(404);
            header('Content-Type: text/plain; charset=utf-8');
            if ($method !== 'HEAD') echo "Not Found\n";
            return;
        }
        ninjatrader8ServeSource($method, $file, $match[1]);
        return;
    }
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    if ($method !== 'HEAD') echo ninjatrader8PageHtml();
}
