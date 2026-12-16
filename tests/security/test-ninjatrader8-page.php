<?php
// Risk Control Cash page: code bars, sizing example, quote plan, download.
$root = dirname(__DIR__, 2);
$n = 0;
function check($ok, string $name): void
{
    global $n;
    if (!$ok) throw new RuntimeException('FAIL: ' . $name);
    $n++;
}

require_once $root . '/ninjatrader8-page.php';
$source = file_get_contents($root . '/ninjatrader8/TraderAssistant.cs');
check(str_contains($source, 'class TraderAssistant : Indicator') && str_contains($source, 'Name = "Trader Assistant";'), 'el archivo es un indicador llamado Trader Assistant');
$nsPos = strpos($source, 'namespace NinjaTrader.NinjaScript.Indicators');
$enumUnitPos = strpos($source, 'public enum RccLevelUnit');
$enumSizePos = strpos($source, 'public enum RccCopySize');
$enumStopPos = strpos($source, 'public enum RccCopyStop');
check($nsPos !== false && $enumUnitPos !== false && $enumSizePos !== false && $enumStopPos !== false && $enumUnitPos < $nsPos && $enumSizePos < $nsPos && $enumStopPos < $nsPos, 'enums de NinjaScriptProperty fuera de Indicators para evitar CS0246 al compilar F5');
check(str_contains($source, 'internal class RccFill') && !str_contains($source, 'internal struct RccFill'), 'RccFill es class y no struct para evitar CS1654 en foreach');
check(str_contains($source, 'RefreshClock()') && str_contains($source, 'Reloj de mercados') && str_contains($source, 'cierra en') && str_contains($source, 'ClockIsOpen('), 'el panel de NinjaTrader muestra el reloj de mercados y la cuenta regresiva de vela');
check(str_contains($source, 'ApplyLightTheme(card)') && str_contains($source, 'BuildButtonTemplate()') && str_contains($source, 'BuildTextBoxTemplate()') && str_contains($source, 'PART_ContentHost') && str_contains($source, 'BuildCheckBoxTemplate()') && !str_contains($source, 'new Expander') && str_contains($source, 'HandleNumKey(') && str_contains($source, 'InsertChar(') && str_contains($source, 'FieldWithDropdown(') && str_contains($source, 'box.PreviewTextInput +=') && str_contains($source, 'box.TextChanged +=') && str_contains($source, 'Foreground = Brushes.Black') && str_contains($source, 'Keyboard.Focus(tb)'), 'panel Trader Assistant anula skin oscuro, edita numeros directo en PreviewKeyDown y ofrece listas desplegables');
check(!str_contains($source, 'F9 Compra') && !str_contains($source, 'F10 Venta') && !str_contains($source, 'F11 Cierra') && !str_contains($source, 'F12 BE') && !str_contains($source, 'F9 compra') && !str_contains($source, 'BuildFieldGuide') && !str_contains($source, 'Guia: que poner y que esperar'), 'Trader Assistant elimina F9/F10/F11/F12 y la guia teorica inferior');
check(str_contains($source, 'stop.StopPriceChanged = desired;') && str_contains($source, 'stop.QuantityChanged = stop.Quantity;') && str_contains($source, 'account.Change(toChange.ToArray());') && str_contains($source, 'FindProtectiveStops(') && str_contains($source, 'OrderAction.BuyToCover') && str_contains($source, 'OrderAction.SellShort') && str_contains($source, 'CurrentExitReferencePrice(') && str_contains($source, 'account.OrderUpdate += OnOrderUpdate;') && str_contains($source, 'beDoneAccounts') && str_contains($source, 'Draw.HorizontalLine(') && str_contains($source, 'UpdateChartStopLines()'), 'Trader Assistant mueve realmente el stop en NT8 con StopPriceChanged, soporta BuyToCover/SellShort, Bid/Ask y reporta rechazos OrderUpdate');
check(str_contains($source, 'account.Flatten(flattenInstruments);') && str_contains($source, 'CancelPendingEntries(') && str_contains($source, 'IsPendingEntryOrder(') && str_contains($source, 'ResolveActionAccounts(') && str_contains($source, 'PickDefaultAccount()') && str_contains($source, 'TryGetChartTraderAccount()') && str_contains($source, 'MatchesInstrument('), 'Trader Assistant ejecuta account.Flatten, cancela toda orden en espera del instrumento y resuelve cuentas activas / Chart Trader');
check(str_contains($source, 'SavedAccountsByInstrument') && str_contains($source, 'CaptureSelectedAccounts()') && str_contains($source, 'selectedAccounts=') && str_contains($source, 'hasSavedAccounts=') && str_contains($source, 'isBuildingPanel') && str_contains($source, 'panelLeft='), 'Trader Assistant conserva las cuentas seleccionadas y posicion del panel al cambiar temporalidad');
check(str_contains($source, 'BoxLine("qty"') && str_contains($source, 'pendingByPrice='), 'los números del panel se guardan por instrumento');
check(substr_count($source, '#region Barra') === 9, 'nueve barras de código');
$bars = ninjatrader8Bars($source);
check(count($bars) === 9 && $bars[0]['title'] === 'Licencia', 'las barras se leen del archivo');

$v2Source = (string)file_get_contents($root . '/ninjatrader8/TraderAssistantV2.cs');
check(str_contains($v2Source, 'class TraderAssistantV2 : Indicator') && str_contains($v2Source, 'Name = "Trader Assistant V2";'), 'TraderAssistantV2.cs es un indicador llamado Trader Assistant V2');
check(str_contains($v2Source, 'authorized = false;') && str_contains($v2Source, 'if (!authorized)') && str_contains($v2Source, 'ShowDialogBox("Efectuar operacion"') && str_contains($v2Source, 'ConfirmarOrdenes = false'), 'V2 exige autorización; la ventana Efectuar operación queda apagada salvo que el usuario la encienda');
check(substr_count($v2Source, 'account.Submit(') === 3 && substr_count($v2Source, 'ShowDialogBox("Efectuar operacion"') === 3 && str_contains($v2Source, '<NinjaTrader>') && str_contains($v2Source, 'EnsureAtmFile') && str_contains($v2Source, 'Gestion de stop') && str_contains($v2Source, 'Globex '), 'V2 escribe un ATM que NinjaTrader puede cargar, agrupa el panel y muestra Globex');
check(preg_match_all('/#region Barra \\d+ - /', $v2Source) === 9, 'V2 tiene 9 barras');
check(str_contains($v2Source, 'stop.StopPriceChanged = desired;') && str_contains($v2Source, 'stop.QuantityChanged = stop.Quantity;') && str_contains($v2Source, 'account.Change(toChange.ToArray());') && str_contains($v2Source, 'Que hace el stop') && str_contains($v2Source, 'TAV2-LIVE-STOP'), 'V2 mueve el stop con Change y lo explica en el panel y en el gráfico');
check(str_contains($v2Source, 'ActivarCopytrading') && str_contains($v2Source, 'follower.Submit(') && str_contains($v2Source, 'enum Tav2CopySize') && substr_count($v2Source, 'account.Submit(') === 3, 'V2 copia a seguidoras sin añadir un cuarto account.Submit');
check(str_contains($v2Source, 'FromRgb(32, 32, 32)') && str_contains($v2Source, 'lepoco/wpfui') && str_contains($v2Source, 'MistBackground'), 'el panel de V2 usa la superficie Fluent de WPF-UI');
check(str_contains($v2Source, 'new AccountSelector') && str_contains($v2Source, 'DesiredAccount') && str_contains($v2Source, 'PositionUpdate') && str_contains($v2Source, 'BorderThinBrush') && str_contains($v2Source, 'HalfTick/NinjaTraderAddOnProject') && substr_count($v2Source, 'account.Submit(') === 3, 'V2 elige la cuenta como el AddOn y el borde sigue el skin');
$v2Css = (string)file_get_contents($root . '/ninjatrader8/panel.css');
check(str_contains($v2Css, '#07080A') && str_contains($v2Css, '.nt8-repo-card.nt8-repo-card--default'), 'las tarjetas destacadas llevan el degradado Titanium Mist');
$pgSource = (string)file_get_contents($root . '/ninjatrader8/PropGuardShield.cs');
check(str_contains($pgSource, 'class PropGuardShield : Indicator') && str_contains($pgSource, 'Name = "PropGuardShield";'), 'PropGuardShield.cs es un indicador llamado PropGuardShield');
$pgNsPos = strpos($pgSource, 'namespace NinjaTrader.NinjaScript.Indicators');
$pgEnumPos = strpos($pgSource, 'public enum PgsDrawdownMode');
check($pgNsPos !== false && $pgEnumPos !== false && $pgEnumPos < $pgNsPos, 'PgsDrawdownMode está fuera de Indicators para evitar CS0246');
check(str_contains($pgSource, 'ApplyLightTheme(card)') && str_contains($pgSource, 'BuildButtonTemplate()') && str_contains($pgSource, 'BuildTextBoxTemplate()') && str_contains($pgSource, 'PART_ContentHost') && str_contains($pgSource, 'BuildCheckBoxTemplate()') && !str_contains($pgSource, 'new Expander') && str_contains($pgSource, 'HandleNumKey(') && str_contains($pgSource, 'InsertChar(') && str_contains($pgSource, 'FieldWithControls(') && str_contains($pgSource, 'BuildFieldGuide()') && str_contains($pgSource, 'Guia: que poner y que esperar') && str_contains($pgSource, 'HMACSHA256') && str_contains($pgSource, 'news_calendar.csv') && str_contains($pgSource, 'auditoria_'), 'PropGuardShield incluye los 4 escudos, HMAC-SHA256, calendario de noticias, CSV y panel WPF inmune al skin oscuro con edición directa');
check(substr_count($pgSource, '#region Barra') === 9, 'PropGuardShield tiene nueve barras de código');
$pgBars = ninjatrader8Bars($pgSource, ninjatrader8PropGuardAboutMap());
check(count($pgBars) === 9 && str_contains($pgBars[0]['title'], 'Licencia'), 'las 9 barras de PropGuardShield se leen del archivo');

$html = ninjatrader8PageHtml();
check(str_contains($html, 'panel.css?v=29'), 'el CSS del panel no queda en una caché vieja');
check(str_contains($v2Css, 'backdrop-filter: blur(18px) saturate(140%)') && str_contains($v2Css, '.nt8-repo-card.nt8-repo-card--outline') && str_contains($v2Css, 'rgba(18, 18, 21, 0.88)') && str_contains($v2Css, 'rgba(255, 255, 255, 0.88)') && !str_contains($v2Css, '#F8EADB 0%'), 'las tarjetas de biblioteca se leen en claro y en oscuro, sin velo de color');
check(str_contains($v2Css, '.nt8-topbar') && preg_match('/\.nt8-topbar\s*\{[^}]*z-index:\s*50/', $v2Css) === 1 && str_contains($v2Css, '.nt8-profile-pop') && preg_match('/\.nt8-profile-pop\s*\{[^}]*background:\s*var\(--nt8-surface\)/', $v2Css) === 1 && !str_contains($v2Css, '#F8EADB'), 'el elegidor de perfiles queda por delante y usa el color de la plataforma en los dos modos');
check(str_contains($html, '<h3 class="nt8-repo-title">Trader Assistant</h3>') && str_contains($html, '<h3 class="nt8-repo-title">PropGuardShield</h3>') && str_contains($html, 'radial-gradient') === false, 'el HTML muestra Trader Assistant y PropGuardShield y no incrusta el fondo');
check(str_contains($html, 'id="calc"') && str_contains($html, 'Copiar para NinjaTrader'), 'calculadora y copia');
check(str_contains($html, 'data-nt8-shadow-unlocked="0"') && str_contains($html, 'id="shadow-lock-btn"') && str_contains($html, 'id="propguard-lock-btn"') && str_contains($html, 'm4.75 6.25s-1-4.5 3.25-4.5 3.25 4.5 3.25 4.5'), 'ambas tarjetas bloqueadas por defecto con botón de candado Charm Icons');
check(str_contains($html, 'id="shadow-whatsapp-btn"') && str_contains($html, 'id="propguard-whatsapp-btn"') && str_contains($html, 'https://wa.me/18294721257?text='), 'botones de WhatsApp con número oficial de la plataforma en ambos paneles');
check(str_contains($html, 'id="nt8-bars-locked"') && substr_count($html, '<details class="bar"') === 0 && substr_count($html, '<details class="bar-pg"') === 0 && !str_contains($html, 'HardwareId') && !str_contains($html, 'EvaluateTrailingDrawdown'), 'las 9 barras de ambos paneles no se filtran en SSR mientras está bloqueado');
check(!str_contains($html, '592010'), 'el código de desbloqueo nunca aparece en texto plano en el HTML');
check(stripos($html, '<script>') === false, 'sin script en línea');

$bundleSource = (string)file_get_contents($root . '/ninjatrader8/panel.bundle.js');
check(!str_contains($bundleSource, '592010'), 'el código de desbloqueo nunca aparece en el bundle JS del cliente');

$btc = ninjatrader8QuotePlan('btc/usdt');
$es = ninjatrader8QuotePlan('ES=F');
$bad = ninjatrader8QuotePlan('https://evil.test/x');
check($btc !== null && $btc['kind'] === 'ccxt' && str_starts_with($btc['url'], 'https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT') && str_starts_with($btc['urls'][1], 'https://api.binance.us/api/v3/ticker/price?symbol=BTCUSDT'), 'BTC/USDT va a Binance y, si esa sede no responde, a Binance.US');
check($es !== null && $es['kind'] === 'yahoo' && str_contains($es['url'], 'query1.finance.yahoo.com') && str_contains($es['url'], 'ES%3DF'), 'ES=F va al gráfico de Yahoo');
check($bad === null && ninjatrader8QuotePlan('../etc/passwd') === null, 'un símbolo ajeno no arma URL');
check(ninjatrader8ReadPrice('ccxt', '{"price":"64210.5"}') === 64210.5, 'lee el precio de Binance');
check(ninjatrader8ReadPrice('yahoo', '{"chart":{"result":[{"meta":{"regularMarketPrice":5123.25}}]}}') === 5123.25, 'lee el precio de Yahoo');

$router = file_get_contents($root . '/router.php');
$routeAt = strpos($router, "\$uri === '/ninjatrader8'");
$shareAt = strpos($router, "preg_match('~^/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)/?\$~'");
check($routeAt !== false && $shareAt !== false && $routeAt < $shareAt, 'la ruta gana al slug de Hatch');
check(str_contains($router, "\$uri === '/ninjatrader8/unlock'") && str_contains($router, "\$uri === '/ninjatrader8/lock'"), 'router enruta /ninjatrader8/unlock y /ninjatrader8/lock');

$port = random_int(20000, 40000);
$proc = proc_open(['php', '-S', "127.0.0.1:$port", $root . '/router.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
for ($i = 0; $i < 50; $i++) {
    if (@fsockopen('127.0.0.1', $port)) break;
    usleep(100000);
}
$req = static function (string $path, string $method = 'GET', ?string $payload = null, ?string $cookieJar = null, array $extraHeaders = []) use ($port): array {
    $headerFile = tempnam(sys_get_temp_dir(), 'nt8h');
    $bodyFile = tempnam(sys_get_temp_dir(), 'nt8b');
    $cmd = ['curl', '-sS', '-D', $headerFile, '-o', $bodyFile, '-X', $method, '--max-time', '15', '-w', '%{http_code}'];
    if ($cookieJar !== null) {
        $cmd[] = '-b';
        $cmd[] = $cookieJar;
        $cmd[] = '-c';
        $cmd[] = $cookieJar;
    }
    foreach ($extraHeaders as $h) {
        $cmd[] = '-H';
        $cmd[] = $h;
    }
    if ($payload !== null) {
        $cmd[] = '-H';
        $cmd[] = 'Content-Type: application/json';
        $cmd[] = '-d';
        $cmd[] = $payload;
    }
    $cmd[] = "http://127.0.0.1:$port$path";
    $proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    $statusText = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    proc_close($proc);
    $headers = (string)file_get_contents($headerFile);
    $body = (string)file_get_contents($bodyFile);
    unlink($headerFile);
    unlink($bodyFile);
    return [(int)$statusText, $headers, $body];
};
$get = static fn(string $path, string $method = 'GET'): array => $req($path, $method);

[$status, $headers, $body] = $get('/ninjatrader8');
check($status === 200 && stripos($headers, 'text/html') !== false && str_contains($body, 'id="copy-file"') && str_contains($body, 'id="copy-propguard"'), 'la página responde con Trader Assistant y PropGuardShield');
check(stripos($headers, 'noindex') !== false, 'no se indexa');
check(str_contains($body, 'id="nt8-root"') && str_contains($body, 'nt8-repo-card--default') && str_contains($body, 'nt8-repo-card--outline'), 'cada script se presenta en tarjeta RepoCard');
check(str_contains($body, '<h1 class="nt8-h1">Scriptscode&gt;</h1>') && str_contains($body, 'm196.19 75.562'), 'cabecera Scriptscode> y nuevo icono SVG');
check(str_contains($body, 'data-platform="ninjatrader8"') && str_contains($body, 'data-platform="tradingview"') && str_contains($body, 'data-platform="metatrader5"') && str_contains($body, 'data-platform="forex"'), 'logos de NinjaTrader 8 + TradingView + MetaTrader 5 + Forex');
check(str_contains($body, 'id="open-market-hours"') && str_contains($body, 'M2 12C2 6.477 6.477 2 12 2s10 4.477 10 10s-4.477 10-10 10S2 17.523 2 12') && str_contains($body, 'id="nt8-markets"') && str_contains($body, 'apertura de vela'), 'botón de horarios de mercados con icono Majesticons y fallback SSR');
check(str_contains($body, 'id="open-manual"') && str_contains($body, 'M18 18c0 2.4.352 4-1.598 4H5.75') && str_contains($body, 'Strategies') && str_contains($body, 'NinjaScript Editor') && str_contains($body, 'Sim101'), 'botón de manual con icono Vadivam y guía de instalación en Indicators');
$manualAt = strpos($body, 'id="open-manual"');
$profileAt = strpos($body, 'id="nt8-profile"');
$profileFaces = glob($root . '/ninjatrader8/profiles/*.svg') ?: [];
$mateo = (string)file_get_contents($root . '/ninjatrader8/profiles/mateo-vega.svg');
$elena = (string)file_get_contents($root . '/ninjatrader8/profiles/elena-vega.svg');
check($manualAt !== false && $profileAt !== false && $manualAt < $profileAt && str_contains($body, 'data-nt8-profile-count="200"') && str_contains($body, 'mateo-vega') && str_contains($body, 'elena-vega') && str_contains($body, 'Mateo Vega') && str_contains($body, 'Elena Vega') && !str_contains($body, 'profiles/nora.svg') && count($profileFaces) === 200 && str_contains($mateo, 'aria-label="Folks avatar"') && str_contains($elena, 'aria-label="Folks avatar"') && !str_contains($mateo, '<rect width="160" height="160" fill=') && !str_contains($elena, '<rect width="160" height="160" fill=') && !is_file($root . '/ninjatrader8/profiles/nora.svg') && !is_file($root . '/ninjatrader8/profiles/sol-vega.svg'), 'a la derecha del manual hay 200 caras Folks sin fondo, con nombre según el género');
check(str_contains($v2Css, '.nt8-profile-face') && str_contains($v2Css, 'background: transparent') && !str_contains($v2Css, 'invert(1) hue-rotate(180deg)'), 'las caras no llevan filtro ni fondo en claro ni en oscuro');
check(str_contains($body, 'id="shadow-lock-btn"') && str_contains($body, 'id="shadow-whatsapp-btn"') && str_contains($body, 'id="propguard-lock-btn"') && str_contains($body, 'id="propguard-whatsapp-btn"') && str_contains($body, 'data-nt8-shadow-unlocked="0"'), 'candados Charm Icons y enlaces WhatsApp presentes en SSR para ambos paneles');
check(str_contains($body, 'id="nt8-legal-info"') && str_contains($body, 'Plataforma creada por <strong>hashcodcodespace.dev</strong>, marca de <strong>DIKTATCART</strong>') && str_contains($body, '402-0936929-3') && str_contains($body, '3323LV-PF') && str_contains($body, '/legal/rnc.pdf') && str_contains($body, '/legal/mercantil.pdf'), 'pie de página incluye información legal, RNC, Registro Mercantil y marca DIKTATCART');
[$rncPdfStatus, $rncPdfHeaders] = $get('/legal/rnc.pdf', 'HEAD');
check($rncPdfStatus === 200 && stripos($rncPdfHeaders, 'application/pdf') !== false, '/legal/rnc.pdf responde 200 PDF');
[$rmPdfStatus, $rmPdfHeaders] = $get('/legal/mercantil.pdf', 'HEAD');
check($rmPdfStatus === 200 && stripos($rmPdfHeaders, 'application/pdf') !== false, '/legal/mercantil.pdf responde 200 PDF');
check(stripos($body, 'libreta') === false, 'se quitó el texto y diseño de libreta');
[$cssStatus, $cssHeaders, $cssBody] = $get('/ninjatrader8/panel.css');
check($cssStatus === 200 && stripos($cssHeaders, 'text/css') !== false, 'la hoja de estilos se sirve');
check(str_contains($cssBody, '--nt8-bg: #ffffff') && str_contains($cssBody, '#f4f3ee') && str_contains($cssBody, '#bab8b1') && str_contains($cssBody, '#545558') && str_contains($cssBody, '#0d0e10') && str_contains($cssBody, 'linear-gradient(') && str_contains($cssBody, 'radial-gradient(') && !str_contains($cssBody, '#efeae0') && !str_contains($cssBody, '.sheet::before'), 'fondo gradiente Silver Gelatin con trama de puntos y sin diseño de libreta');
check(str_contains($cssBody, '.nt8-manual-dialog') && str_contains($cssBody, '.nt8-manual-trigger') && str_contains($cssBody, '.nt8-unlock-dialog') && str_contains($cssBody, '.nt8-lock-btn') && str_contains($cssBody, '.nt8-markets-dialog') && str_contains($cssBody, '.nt8-candle-timer'), 'estilos del botón/modal de manual, horarios de mercados, velas y candado presentes');
check(str_contains($cssBody, '.fui-pull-cord.pcd') && str_contains($cssBody, '.pcd-pull') && str_contains($cssBody, ':root[data-theme="dark"]'), 'estilos del PullCord izquierdo y modo oscuro completo presentes');
check(str_contains($cssBody, "background: transparent;\n  color: #09090b;"), 'icono principal en negro sin fondo negro');
[$jsStatus] = $get('/ninjatrader8/size.js');
check($jsStatus === 200, 'el cálculo se sirve');
[$bundleStatus, $bundleHeaders, $bundleBody] = $get('/ninjatrader8/panel.bundle.js');
check($bundleStatus === 200 && stripos($bundleHeaders, 'javascript') !== false && str_contains($bundleBody, 'fui-pull-cord') && str_contains($bundleBody, 'nt8-theme') && str_contains($bundleBody, 'propguard-lock-btn') && str_contains($bundleBody, 'nt8-markets-dialog') && str_contains($bundleBody, 'nt8-candle-tf') && str_contains($bundleBody, 'nt8-profile') && str_contains($bundleBody, 'data-nt8-profile'), 'el bundle React/Animate UI con PullCord, tema, PropGuardShield, reloj de mercados y el perfil guardado se sirve');

// Locked by default: TraderAssistant.cs, PropGuardShield.cs and their JSON endpoints return 403.
[$lockedCsStatus, , $lockedCsBody] = $get('/ninjatrader8/TraderAssistant.cs');
check($lockedCsStatus === 403 && !str_contains($lockedCsBody, 'class TraderAssistant'), 'TraderAssistant.cs responde 403 mientras está bloqueado');
[$lockedJsonStatus, , $lockedJsonBody] = $get('/ninjatrader8/script?file=TraderAssistant.cs');
$lockedJson = json_decode($lockedJsonBody, true);
check($lockedJsonStatus === 403 && !empty($lockedJson['locked']) && empty($lockedJson['code']), '/ninjatrader8/script?file=TraderAssistant.cs responde 403 bloqueado');
[$lockedPgCsStatus, , $lockedPgCsBody] = $get('/ninjatrader8/PropGuardShield.cs');
check($lockedPgCsStatus === 403 && !str_contains($lockedPgCsBody, 'class PropGuardShield'), 'PropGuardShield.cs responde 403 mientras está bloqueado');
[$lockedV2Status, , $lockedV2Body] = $get('/ninjatrader8/TraderAssistantV2.cs');
check($lockedV2Status === 403 && !str_contains($lockedV2Body, 'class TraderAssistantV2'), 'TraderAssistantV2.cs responde 403 mientras está bloqueado');
[$lockedPgJsonStatus, , $lockedPgJsonBody] = $get('/ninjatrader8/script?file=PropGuardShield.cs');
$lockedPgJson = json_decode($lockedPgJsonBody, true);
check($lockedPgJsonStatus === 403 && !empty($lockedPgJson['locked']) && empty($lockedPgJson['code']), '/ninjatrader8/script?file=PropGuardShield.cs responde 403 bloqueado');

// Unlock endpoint rejects GET (405), cross-origin (403), and wrong code (403).
[$unlockGetStatus, $unlockGetHeaders] = $get('/ninjatrader8/unlock', 'GET');
check($unlockGetStatus === 405 && stripos($unlockGetHeaders, 'Allow: POST') !== false, 'GET /ninjatrader8/unlock responde 405');
[$crossOriginStatus] = $req('/ninjatrader8/unlock', 'POST', '{"code":"592010"}', null, ['Origin: https://evil.example']);
check($crossOriginStatus === 403, 'POST /ninjatrader8/unlock rechaza origen externo');

$cookieJar = tempnam(sys_get_temp_dir(), 'nt8cj');
[$badUnlockStatus, $badUnlockHeaders, $badUnlockBody] = $req('/ninjatrader8/unlock', 'POST', '{"code":"000000"}', $cookieJar);
check($badUnlockStatus === 403 && stripos($badUnlockHeaders, 'nt8_shadow_unlock=') === false, 'código incorrecto devuelve 403 sin emitir cookie');

// Valid code unlocks and issues HttpOnly SameSite=Lax cookie + both 9-bar payloads.
[$okUnlockStatus, $okUnlockHeaders, $okUnlockBody] = $req('/ninjatrader8/unlock', 'POST', '{"code":"592010"}', $cookieJar);
$okUnlock = json_decode($okUnlockBody, true);
check($okUnlockStatus === 200 && !empty($okUnlock['ok']) && !empty($okUnlock['unlocked']) && count($okUnlock['bars'] ?? []) === 9 && count($okUnlock['propGuardBars'] ?? []) === 9, 'código válido desbloquea y entrega las 9 barras de ambos paneles');
check(stripos($okUnlockHeaders, 'Set-Cookie: nt8_shadow_unlock=') !== false && stripos($okUnlockHeaders, 'HttpOnly') !== false && stripos($okUnlockHeaders, 'SameSite=Lax') !== false, 'cookie de desbloqueo firmada con HttpOnly y SameSite=Lax');

// With unlock cookie: .cs downloads, script JSON, and SSR 9 bars for both scripts succeed.
[$srcStatus, $srcHeaders, $srcBody] = $req('/ninjatrader8/TraderAssistant.cs', 'GET', null, $cookieJar);
check($srcStatus === 200 && str_contains($srcBody, 'class TraderAssistant'), 'con cookie válida TraderAssistant.cs se descarga');
check(stripos($srcHeaders, 'text/plain') !== false, 'el .cs no es HTML');
[$unlockedJsonStatus, , $unlockedJsonBody] = $req('/ninjatrader8/script?file=TraderAssistant.cs', 'GET', null, $cookieJar);
$unlockedJson = json_decode($unlockedJsonBody, true);
check($unlockedJsonStatus === 200 && !empty($unlockedJson['ok']) && str_contains((string)($unlockedJson['code'] ?? ''), 'class TraderAssistant'), 'con cookie válida /ninjatrader8/script entrega TraderAssistant.cs');

[$v2SrcStatus, , $v2SrcBody] = $req('/ninjatrader8/TraderAssistantV2.cs', 'GET', null, $cookieJar);
check($v2SrcStatus === 200 && str_contains($v2SrcBody, 'class TraderAssistantV2'), 'con cookie válida TraderAssistantV2.cs se descarga');
[$pgSrcStatus, $pgSrcHeaders, $pgSrcBody] = $req('/ninjatrader8/PropGuardShield.cs', 'GET', null, $cookieJar);
check($pgSrcStatus === 200 && str_contains($pgSrcBody, 'class PropGuardShield') && stripos($pgSrcHeaders, 'text/plain') !== false, 'con cookie válida PropGuardShield.cs se descarga en text/plain');
[$unlockedPgJsonStatus, , $unlockedPgJsonBody] = $req('/ninjatrader8/script?file=PropGuardShield.cs', 'GET', null, $cookieJar);
$unlockedPgJson = json_decode($unlockedPgJsonBody, true);
check($unlockedPgJsonStatus === 200 && !empty($unlockedPgJson['ok']) && str_contains((string)($unlockedPgJson['code'] ?? ''), 'class PropGuardShield'), 'con cookie válida /ninjatrader8/script entrega PropGuardShield.cs');

[$unlockedPageStatus, , $unlockedPageBody] = $req('/ninjatrader8', 'GET', null, $cookieJar);
check($unlockedPageStatus === 200 && str_contains($unlockedPageBody, 'data-nt8-shadow-unlocked="1"') && substr_count($unlockedPageBody, '<details class="bar"') === 9 && substr_count($unlockedPageBody, '<details class="bar-pg"') === 9, 'con cookie válida SSR muestra las 9 barras de ambos paneles');

// Re-lock clears cookie and restores 403 gate for both scripts.
[$relockStatus, , $relockBody] = $req('/ninjatrader8/lock', 'POST', '{}', $cookieJar);
$relockData = json_decode($relockBody, true);
check($relockStatus === 200 && !empty($relockData['ok']) && ($relockData['unlocked'] ?? true) === false, 'POST /ninjatrader8/lock vuelve a bloquear');
[$relockedCsStatus] = $req('/ninjatrader8/TraderAssistant.cs', 'GET', null, $cookieJar);
check($relockedCsStatus === 403, 'tras re-bloquear TraderAssistant.cs vuelve a responder 403');
[$relockedPgCsStatus] = $req('/ninjatrader8/PropGuardShield.cs', 'GET', null, $cookieJar);
check($relockedPgCsStatus === 403, 'tras re-bloquear PropGuardShield.cs vuelve a responder 403');
@unlink($cookieJar);

foreach (ninjatrader8ExtraScripts() as $script) {
    [$extraStatus, $extraHeaders, $extraBody] = $get('/ninjatrader8/' . $script['file']);
    check($extraStatus === 200 && stripos($extraHeaders, 'text/plain') !== false, $script['file'] . ' se descarga');
    check(str_contains($extraBody, 'class ' . pathinfo($script['file'], PATHINFO_FILENAME) . ' : Indicator'), $script['file'] . ' es un indicador');
    check(str_contains($extraBody, 'OnBarUpdate') && str_contains($extraBody, 'NinjaScript generated code') && !str_contains($extraBody, 'CreateOrder'), $script['file'] . ' dibuja y no envía órdenes');
    check(str_contains($html, $script['name']) && str_contains($html, 'data-copy-file="/ninjatrader8/' . $script['file'] . '"'), $script['name'] . ' se puede copiar');
}
[$missingStatus] = $get('/ninjatrader8/Nope.cs');
check($missingStatus === 404, 'un .cs ajeno no se sirve');
[$missingJsonStatus] = $get('/ninjatrader8/script?file=../router.php');
check($missingJsonStatus === 404, 'traversal en /ninjatrader8/script bloqueado');
[$catStatus, $catHeaders, $catBody] = $get('/ninjatrader8/scripts-catalog.json');
check($catStatus === 200 && stripos($catHeaders, 'application/json') !== false, 'scripts-catalog.json se sirve');
$manifest = json_decode($catBody, true);
check(is_array($manifest) && (int)($manifest['total_scripts'] ?? 0) === 206 && (int)($manifest['library_scripts'] ?? 0) === 200, 'catálogo Serde reporta 206 totales y 200 nuevos');
$libCount = 0;
foreach ($manifest['scripts'] as $entry) {
    $resolved = ninjatrader8AllowedSource((string)($entry['file'] ?? ''));
    check($resolved !== null && is_file($resolved), ($entry['file'] ?? '?') . ' existe en allowlist');
    $raw = (string)file_get_contents($resolved);
    check(hash('sha256', $raw) === (string)($entry['sha256'] ?? ''), ($entry['file'] ?? '?') . ' coincide con SHA-256 Serde');
    if (empty($entry['featured'])) {
        check(str_contains($raw, 'class ' . $entry['class_name'] . ' : Indicator'), $entry['file'] . ' declara Indicator');
        check(str_contains($raw, 'OnBarUpdate') && str_contains($raw, 'NinjaScript generated code') && str_contains($raw, 'namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns') && str_contains($raw, 'namespace NinjaTrader.NinjaScript.Strategies') && !str_contains($raw, 'CreateOrder'), $entry['file'] . ' es seguro, tiene regiones NT8 completas y sin CreateOrder');
        check(str_contains($raw, 'card.Resources[typeof(TextBlock)] = textStyle;') && str_contains($raw, 'UserControlCollection.Add(guideCard);') && str_contains($raw, 'UserControlCollection.Remove(guideCard);') && str_contains($raw, 'FrozenBrush(45, 45, 45)') && str_contains($raw, 'lepoco/wpfui') && str_contains($raw, 'BorderThinBrush') && str_contains($raw, 'HalfTick/NinjaTraderAddOnProject') && !str_contains($raw, 'Draw.TextFixed('), $entry['file'] . ' usa tarjeta Fluent de WPF-UI, con borde del skin');
        $onBarPos = strpos($raw, 'OnBarUpdate()');
        $genPos = strpos($raw, '#region NinjaScript generated code');
        $onBarSlice = ($onBarPos !== false && $genPos !== false && $genPos > $onBarPos) ? substr($raw, $onBarPos, $genPos - $onBarPos) : '';
        check(!str_contains($onBarSlice, 'new SolidColorBrush') && !str_contains($raw, 'public enum '), $entry['file'] . ' sin SolidColorBrush sin congelar en OnBarUpdate ni enum en Indicators');
        if (!in_array($entry['file'], ['RccPriorDay.cs', 'RccApertura.cs', 'RccContratos.cs'], true)) {
            $libCount++;
        }
    }
}
check($libCount === 200, 'exactamente 200 scripts nuevos validados en disco');
[$sampleStatus, $sampleHeaders, $sampleBody] = $get('/ninjatrader8/RccSuperTrend.cs');
check($sampleStatus === 200 && stripos($sampleHeaders, 'text/plain') !== false && str_contains($sampleBody, 'class RccSuperTrend : Indicator'), 'RccSuperTrend.cs se descarga vía HTTP');
[$jsonScriptStatus, $jsonScriptHeaders, $jsonScriptBody] = $get('/ninjatrader8/script?file=RccVwapBands.cs');
$jsonScript = json_decode($jsonScriptBody, true);
check($jsonScriptStatus === 200 && stripos($jsonScriptHeaders, 'application/json') !== false && !empty($jsonScript['ok']) && str_contains((string)($jsonScript['code'] ?? ''), 'class RccVwapBands : Indicator'), '/ninjatrader8/script entrega código JSON seguro');
[$badStatus] = $get('/ninjatrader8/quote?symbol=https://evil');
check($badStatus === 400, 'un símbolo inválido no sale a la red');
[$postStatus, $postHeaders] = $get('/ninjatrader8', 'POST');
check($postStatus === 405 && stripos($postHeaders, 'Allow: GET, HEAD') !== false, 'POST no está permitido');

if (is_resource($proc)) {
    proc_terminate($proc);
    proc_close($proc);
}
echo "OK ninjatrader8: $n checks\n";
