<?php
declare(strict_types=1);

/**
 * Exports a HIN network as a real TensorFlow Lite FlatBuffer (scripts/hin_export_tflite.py, via the
 * lightweight `flatbuffers` + `tflite` schema-only packages -- never the full TensorFlow toolchain), the
 * same subprocess-bridge idiom as the ONNX and ML-DSA-87 exporters.
 */
require_once __DIR__ . '/hin-export-lib.php';

function hinTfliteExportPython(): string {
    // requirements-hin-export.txt (flatbuffers/tflite) installs into its own venv, separate from
    // /opt/l8-py's numpy<2 pin (requirements-streamlit.txt) -- see the Dockerfile for why.
    return is_executable('/opt/l8-hin-py/bin/python') ? '/opt/l8-hin-py/bin/python' : 'python3';
}

/** @return string raw .tflite bytes */
function hinExportTflite(int $mrn, float $y): string {
    [$topo, $state] = hinExportPrepare($mrn, $y);
    $lf = hinLinearForm($topo, $state);

    $req = (string)json_encode([
        'n' => $lf['n'], 'regions' => $lf['regions'], 'A' => $lf['A'], 'v' => $lf['v'], 'b' => $lf['b'],
        'name' => 'hin_' . $mrn . 'mrn_' . str_replace('.', '_', hinNumber($y)) . 'ymrn',
    ], JSON_UNESCAPED_SLASHES);

    $cmd = [hinTfliteExportPython(), __DIR__ . '/scripts/hin_export_tflite.py', 'export-json'];
    $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
    if (!is_resource($proc)) throw new RuntimeException('hin_tflite_spawn_failed');
    fwrite($pipes[0], $req);
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    @proc_close($proc);

    $result = json_decode(trim($out), true);
    if (!is_array($result) || empty($result['ok']) || !is_string($result['tflite_b64'] ?? null)) {
        throw new RuntimeException('hin_tflite_export_failed');
    }
    $bytes = base64_decode($result['tflite_b64'], true);
    if (!is_string($bytes) || $bytes === '') throw new RuntimeException('hin_tflite_decode_failed');
    return $bytes;
}
