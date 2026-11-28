<?php
declare(strict_types=1);
/**
 * Control de versiones (docs/VERSIONS.md): la versión de la plataforma y su historial, de version.json. La sube
 * scripts/release-version.py con cada cambio que llega a main; la insignia de la página de comienzo (components/platform-intro.js)
 * la muestra. Solo se leen campos acotados: un version.json roto no rompe la página, solo oculta la insignia.
 */

/** @return array{product:string,version:string,channel:string,publishedAt:string,history:list<array>}|null */
function platformVersion(): ?array {
    static $cache = false;
    if ($cache !== false) return $cache;
    $file = (string)(getenv('HASHCOD_VERSION_FILE') ?: __DIR__ . '/version.json');   // la variable solo la usan las pruebas
    $raw = @file_get_contents($file);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    $semver = fn($v) => is_string($v) && preg_match('/^\d{1,4}\.\d{1,4}\.\d{1,5}$/D', $v) === 1;
    if (!is_array($data) || !$semver($data['version'] ?? null)) return $cache = null;
    $date = fn($v) => is_string($v) && strtotime($v) !== false ? gmdate('Y-m-d\TH:i:s\Z', (int)strtotime($v)) : null;
    $text = fn($v, $n) => is_string($v) ? mb_substr(trim($v), 0, $n) : '';
    $history = [];
    foreach (array_slice(is_array($data['history'] ?? null) ? $data['history'] : [], 0, 8) as $h) {
        if (!is_array($h) || !$semver($h['version'] ?? null)) continue;
        $history[] = [
            'version' => $h['version'],
            'channel' => ($h['channel'] ?? '') === 'pre' ? 'pre' : 'stable',
            'publishedAt' => $date($h['publishedAt'] ?? null),
            'title' => $text($h['title'] ?? '', 120),
            'changes' => array_values(array_filter(array_map(fn($c) => $text($c, 300), array_slice(is_array($h['changes'] ?? null) ? $h['changes'] : [], 0, 12)))),
        ];
    }
    return $cache = [
        'product' => $text($data['product'] ?? 'Hashcod Codespace', 60) ?: 'Hashcod Codespace',
        'version' => $data['version'],
        'channel' => ($data['channel'] ?? '') === 'pre' ? 'pre' : 'stable',
        'publishedAt' => $date($data['publishedAt'] ?? null),
        'history' => $history,
    ];
}

/** Bloque de datos (no se ejecuta) para la página: <script type="application/json" id="hashcodRelease">. */
function platformVersionScript(): string {
    $v = platformVersion();
    if ($v === null) return '';
    $json = json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
    return is_string($json) ? '<script type="application/json" id="hashcodRelease">' . $json . '</script>' : '';
}
