<?php
declare(strict_types=1);
require_once __DIR__ . '/magpie-lib.php';

// Reuse the existing connector's strict origin validation and AEAD; purpose/binding isolate its cookies.
const OPEN_DESIGN_CONFIG_COOKIE = 'hashcod_open_design_v1';
const OPEN_DESIGN_CONFIG_TTL = 2592000;

function openDesignOrigin(string $value, string $platformOrigin): ?string {
    $origin = magpieOrigin($value);
    if ($origin === null || strtolower((string)parse_url($origin, PHP_URL_HOST)) === strtolower((string)parse_url($platformOrigin, PHP_URL_HOST))) return null;
    $host = (string)parse_url($origin, PHP_URL_HOST);
    foreach (['.localhost', '.local', '.internal', '.test', '.invalid', '.example'] as $suffix) {
        if (str_ends_with($host, $suffix)) return null;
    }
    return $origin;
}

function openDesignConfig(array $data, string $owner, string $platformOrigin): bool {
    return is_string($data['url'] ?? null) && openDesignOrigin($data['url'], $platformOrigin) === $data['url']
        && is_string($data['owner'] ?? null) && hash_equals($owner, $data['owner']);
}

function openDesignFrameHtml(string $origin): string {
    // This is a trusted, script-free wrapper. All original app code stays on its own origin.
    $src = htmlspecialchars($origin . '/', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenDesign</title>'
        . '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#f7f7f5}iframe{display:block;width:100%;height:100%;border:0}</style></head><body>'
        . '<iframe title="Aplicación original OpenDesign" src="' . $src . '" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-write; fullscreen" allowfullscreen></iframe></body></html>';
}
