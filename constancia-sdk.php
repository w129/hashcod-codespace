<?php
declare(strict_types=1);
/**
 * Public downloads of the verification SDK (sdk/js, sdk/python), built from the sources in the repository on request,
 * byte for byte deterministic (fixed dates and order), so integrators install them straight from the issuer's domain:
 *   /sdk/hashcod-constancia.js                         the Node module (single file, no dependencies)
 *   /sdk/hashcod-constancia-<v>.tgz                    npm install https://<domain>/sdk/hashcod-constancia-<v>.tgz
 *   /sdk/hashcod_constancia-<v>-py3-none-any.whl       pip install https://<domain>/sdk/hashcod_constancia-<v>-py3-none-any.whl
 */

const CONSTANCIA_SDK_JS_FILES = ['package.json', 'index.js', 'index.d.ts', 'cli.js', 'README.md'];
const CONSTANCIA_SDK_PY_FILES = ['__init__.py', '__main__.py', '_ed25519.py'];

function constanciaSdkVersions(): array {
    $pkg = json_decode((string)@file_get_contents(__DIR__ . '/sdk/js/package.json'), true);
    preg_match('/^version = "([0-9.]+)"$/m', (string)@file_get_contents(__DIR__ . '/sdk/python/pyproject.toml'), $m);
    return ['js' => (string)($pkg['version'] ?? ''), 'py' => (string)($m[1] ?? '')];
}

/** Published file names => [content type, builder]. */
function constanciaSdkFiles(): array {
    $v = constanciaSdkVersions();
    return [
        'hashcod-constancia.js' => ['application/javascript; charset=utf-8', fn() => (string)file_get_contents(__DIR__ . '/sdk/js/index.js')],
        "hashcod-constancia-{$v['js']}.tgz" => ['application/gzip', 'constanciaSdkNpmTarball'],
        "hashcod_constancia-{$v['py']}-py3-none-any.whl" => ['application/zip', 'constanciaSdkWheel'],
    ];
}

function constanciaSdkTarHeader(string $name, int $size, int $mode): string {
    $h = str_pad($name, 100, "\0") . sprintf('%07o', $mode) . "\0" . sprintf('%07o', 0) . "\0" . sprintf('%07o', 0) . "\0"
        . sprintf('%011o', $size) . "\0" . sprintf('%011o', 499162500) . "\0" . str_repeat(' ', 8) . '0' . str_repeat("\0", 100)
        . "ustar\0" . '00' . str_pad('', 32, "\0") . str_pad('', 32, "\0") . str_repeat("\0", 8) . str_repeat("\0", 8) . str_repeat("\0", 155);
    $h = str_pad($h, 512, "\0");
    $sum = array_sum(array_map('ord', str_split($h)));
    return substr_replace($h, sprintf('%06o', $sum) . "\0 ", 148, 8);
}

/** npm tarball: package/<file> entries, fixed mtime (1985-10-26, as npm pack), cli.js executable. */
function constanciaSdkNpmTarball(): string {
    $tar = '';
    foreach (CONSTANCIA_SDK_JS_FILES as $f) {
        $data = (string)file_get_contents(__DIR__ . '/sdk/js/' . $f);
        $tar .= constanciaSdkTarHeader('package/' . $f, strlen($data), $f === 'cli.js' ? 0755 : 0644) . $data . str_repeat("\0", (512 - strlen($data) % 512) % 512);
    }
    $tar .= str_repeat("\0", 1024);
    return gzencode($tar, 9);   // gzencode writes no timestamp: deterministic
}

/** Wheel (PEP 427): the package, METADATA, WHEEL, entry_points.txt and RECORD with sha256 of each file. */
function constanciaSdkWheel(): string {
    $v = constanciaSdkVersions()['py'];
    $info = "hashcod_constancia-$v.dist-info";
    $readme = (string)file_get_contents(__DIR__ . '/sdk/python/README.md');
    $files = [];
    foreach (CONSTANCIA_SDK_PY_FILES as $f) $files["hashcod_constancia/$f"] = (string)file_get_contents(__DIR__ . '/sdk/python/hashcod_constancia/' . $f);
    $files["$info/METADATA"] = "Metadata-Version: 2.1\nName: hashcod-constancia\nVersion: $v\nSummary: Verifica constancias Hashcod (W3C VC eddsa-jcs-2022) y la firma de sus webhooks. Solo biblioteca estandar.\n"
        . "Home-page: https://hashcodcodespace.dev/integraciones\nLicense: MIT\nRequires-Python: >=3.8\nDescription-Content-Type: text/markdown\n\n" . $readme;
    $files["$info/WHEEL"] = "Wheel-Version: 1.0\nGenerator: hashcod-codespace\nRoot-Is-Purelib: true\nTag: py3-none-any\n";
    $files["$info/entry_points.txt"] = "[console_scripts]\nhashcod-constancia = hashcod_constancia.__main__:main\n";
    $record = '';
    foreach ($files as $name => $data) $record .= $name . ',sha256=' . rtrim(strtr(base64_encode(hash('sha256', $data, true)), '+/', '-_'), '=') . ',' . strlen($data) . "\n";
    $files["$info/RECORD"] = $record . "$info/RECORD,,\n";
    $tmp = tempnam(sys_get_temp_dir(), 'whl');
    $zip = new ZipArchive();
    $zip->open($tmp, ZipArchive::OVERWRITE);
    foreach ($files as $name => $data) {
        $zip->addFromString($name, $data);
        $zip->setMtimeName($name, 315532800);   // 1980-01-01: deterministic archive
    }
    $zip->close();
    $out = (string)file_get_contents($tmp);
    @unlink($tmp);
    return $out;
}

/** Serves /sdk/<name>; false when the name is not one of the published files. */
function constanciaSdkServe(string $uri): bool {
    $name = substr($uri, strlen('/sdk/'));
    $files = constanciaSdkFiles();
    if (!isset($files[$name])) return false;
    [$type, $build] = $files[$name];
    $body = $build();
    $etag = '"' . substr(hash('sha256', $body), 0, 32) . '"';
    header('Content-Type: ' . $type);
    header('ETag: ' . $etag);
    header('Cache-Control: public, max-age=3600');
    header('Access-Control-Allow-Origin: *');
    header('X-Content-Type-Options: nosniff');
    if (!str_ends_with($name, '.js')) header('Content-Disposition: attachment; filename="' . $name . '"');
    if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) { http_response_code(304); return true; }
    header('Content-Length: ' . strlen($body));
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') echo $body;
    return true;
}
