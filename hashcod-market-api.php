<?php
declare(strict_types=1);

require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/desktop-runtime.php';
require_once __DIR__ . '/hashcod-market-lib.php';

const HASHCOD_MARKET_MAX_BODY = 524288;

// Transport guard, not a Python source-size rule. Tune to the host and runner capacity.
function hashcodMarketBodyLimit(): int {
    $configured = getenv('HASHCOD_MARKET_UPLOAD_BYTES');
    return is_string($configured) && ctype_digit($configured) && (int)$configured >= HASHCOD_MARKET_MAX_BODY
        ? (int)$configured : 16777216;
}

function hashcodMarketJson(array $result, int $status = 200): never {
    http_response_code($status);
    header_remove('Access-Control-Allow-Origin');
    header_remove('Access-Control-Allow-Credentials');
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function hashcodMarketInput(): array {
    $type = strtolower(trim(explode(';', (string)($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
    if ($type !== 'application/json') throw new HashcodMarketInputError('Envía el cuerpo de la solicitud en JSON.', 415);
    $limit = hashcodMarketBodyLimit();
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > $limit) {
        throw new HashcodMarketInputError('La solicitud supera la capacidad de carga configurada en el servidor.', 413);
    }
    $raw = file_get_contents('php://input', false, null, 0, $limit + 1);
    if (is_string($raw) && strlen($raw) > $limit) {
        throw new HashcodMarketInputError('La solicitud supera la capacidad de carga configurada en el servidor.', 413);
    }
    $body = is_string($raw) ? json_decode($raw, true, 12) : null;
    if (!is_array($body) || array_is_list($body)) throw new HashcodMarketInputError('Solicitud no válida.', 400);
    if (($body['action'] ?? '') !== 'save' && strlen($raw) > HASHCOD_MARKET_MAX_BODY) throw new HashcodMarketInputError('La carga supera el límite de 512 KiB.', 413);
    return $body;
}

function hashcodMarketRead(bool $admin): never {
    if ($admin && ($_GET['assets'] ?? '') === 'eligible') hashcodMarketJson(['ok'=>true,'assets'=>hmAssetCatalog()]);
    if (!$admin && ($_GET['assets'] ?? '') === 'mine') hashcodMarketJson(['ok'=>true,'assets'=>hmAssetMine()]);
    $catalog = hashcodMarketCatalog($admin);
    if (!array_key_exists('symbol', $_GET)) {
        $result = ['ok'=>true, 'instruments'=>array_values(array_map('hashcodMarketInstrumentView', $catalog))];
        if ($admin) $result['writable'] = sharedKvEnabled();
        hashcodMarketJson($result);
    }
    $symbol = hashcodMarketSymbol($_GET['symbol']);
    $interval = hashcodMarketInterval($_GET['interval'] ?? '1d');
    $instrument = $catalog[$symbol] ?? null;
    if ($instrument === null) throw new HashcodMarketInputError('No se encontró el instrumento.', 404);
    hashcodMarketJson(['ok'=>true] + hashcodMarketHistory($instrument, $interval));
}

function hashcodMarketAdminChange(): never {
    $body = hashcodMarketInput();
    hashcodMarketRequireWritable();
    if (($body['action'] ?? '') === 'save') {
        $input = $body['instrument'] ?? $body;
        if (!is_array($input)) throw new HashcodMarketInputError('Instrumento no válido.', 422);
        $existing = is_string($input['symbol'] ?? null) ? (hashcodMarketCatalog(true)[strtoupper(trim($input['symbol']))] ?? null) : null;
        if (($existing['recipeMode'] ?? '') === 'tokenization') {
            // Índice automático de una tokenización: el administrador solo cambia nombre, logotipo y si se publica.
            adminRequireAction('market-save', $existing['symbol']);
            $instrument = tokIndexAdminEdit($existing['symbol'], $input);
            adminAuditAppend('market-save', ['symbol'=>$instrument['symbol'], 'source'=>'tokenization', 'active'=>$instrument['active']]);
            hashcodMarketJson(['ok'=>true, 'instrument'=>$instrument, 'runner'=>null]);
        }
        $instrument = hashcodMarketNormalizeInstrument($input);
        adminRequireAction('market-save', $instrument['symbol']);
        $recipe = $body['recipe'] ?? null;
        $instrument = hashcodMarketSave($instrument, $recipe);
        $runner = null;
        if ($instrument['kind'] === 'index' && $instrument['recipeMode'] === 'runner') {
            $stored = hashcodMarketCatalog(true)[$instrument['symbol']];
            try { $runner = $recipe !== null ? hashcodMarketRunnerStart($stored, $stored['recipe'], true) : hashcodMarketRunnerStatus($stored); }
            catch (HashcodMarketInputError $error) { $runner = ['state'=>'pending', 'error'=>$error->getMessage()]; }
            unset($runner['candles'], $runner['key']);
        }
        adminAuditAppend('market-save', ['symbol'=>$instrument['symbol'], 'source'=>$instrument['source'], 'provider'=>$instrument['provider'], 'active'=>$instrument['active'], 'hasRecipe'=>$instrument['hasRecipe']]);
        hashcodMarketJson(['ok'=>true, 'instrument'=>$instrument, 'runner'=>$runner]);
    }
    if (($body['action'] ?? '') === 'tick') {
        $symbol = hashcodMarketSymbol($body['symbol'] ?? null);
        adminRequireAction('market-tick', $symbol);
        $instrument = hashcodMarketCatalog(true)[$symbol] ?? null;
        if (!$instrument || ($instrument['recipeMode'] ?? '') !== 'runner') throw new HashcodMarketInputError('Selecciona un índice Python.', 422);
        if (($instrument['runnerMode'] ?? 'live') !== 'live') throw new HashcodMarketInputError('No se admiten operaciones reales en índices sintéticos.', 422);
        $result = hashcodMarketRunnerTick($instrument, $body['tick'] ?? null);
        hashcodMarketJson(['ok'=>true, 'state'=>$result['state']]);
    }
    if (($body['action'] ?? '') === 'import') {
        $symbol = hashcodMarketSymbol($body['symbol'] ?? null);
        $interval = hashcodMarketInterval($body['interval'] ?? null);
        $candles = hashcodMarketNormalizeCandles($body['candles'] ?? null, $interval);
        adminRequireAction('market-import', $symbol);
        $count = hashcodMarketImport($symbol, $interval, $candles);
        $imported = count($candles);
        adminAuditAppend('market-import', compact('symbol', 'interval', 'imported', 'count'));
        hashcodMarketJson(['ok'=>true] + compact('symbol', 'interval', 'imported', 'count'));
    }
    throw new HashcodMarketInputError('Acción no válida.', 400);
}

/** Called after the platform's normal security bootstrap and exact route check in router.php. */
function hashcodMarketServe(bool $admin): never {
    $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $allowed = ['GET', 'POST'];
    if (!in_array($method, $allowed, true)) {
        header('Allow: ' . implode(', ', $allowed));
        hashcodMarketJson(['ok'=>false, 'error'=>'Método no permitido.'], 405);
    }
    try {
        $site = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
        if (in_array($site, ['same-site', 'cross-site'], true) || ($method === 'POST' && !mldsaOriginAllowed())) {
            throw new HashcodMarketInputError('Origen no autorizado.', 403);
        }
        if ($admin) {
            adminRequire();
        } elseif (!hashcodDesktopBridgeValid() && hashcodAuthSession() === null) {
            throw new HashcodMarketInputError('Inicia sesión para ver el mercado.', 401);
        }
        $rate = securityRateAllowSliding($admin ? 'hashcod_market_admin' : 'hashcod_market_account', $admin ? 60 : 120, 60);
        if (empty($rate['allowed'])) {
            header('Retry-After: 60');
            throw new HashcodMarketInputError('Demasiadas solicitudes. Intenta de nuevo más tarde.', 429);
        }
        if ($method === 'GET') hashcodMarketRead($admin);
        if (!$admin) {
            $body=hashcodMarketInput();
            if (($body['action'] ?? '') === 'asset-consent') hashcodMarketJson(['ok'=>true,'asset'=>hmAssetConsent($body)]);
            if (($body['action'] ?? '') === 'asset-revoke') { hmAssetRevoke($body); hashcodMarketJson(['ok'=>true]); }
            throw new HashcodMarketInputError('Acción no autorizada.',403);
        }
        hashcodMarketAdminChange();
    } catch (HashcodMarketInputError $error) {
        hashcodMarketJson(['ok'=>false, 'error'=>$error->getMessage()], $error->getCode());
    } catch (Throwable $error) {
        error_log('[hashcod-market] request failed: ' . get_class($error));
        hashcodMarketJson(['ok'=>false, 'error'=>'No se pudo acceder a los datos del mercado. Intenta de nuevo.'], 503);
    }
}
