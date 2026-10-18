<?php
/** HIN -> embedded C export: cross-language correctness (gcc-compiled output vs hinForward()), and that
 *  the generated code stays malloc-free / dependency-free, safe for microcontroller targets. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_C_EXPORT_TEST', true);
require_once __DIR__ . '/../hin-c-export.php';
require_once __DIR__ . '/../hin-lib.php';
require_once __DIR__ . '/../hin-c-export-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

function gcc(): ?string {
    foreach (['gcc', 'cc', 'clang'] as $bin) {
        $path = trim((string)shell_exec('command -v ' . escapeshellarg($bin) . ' 2>/dev/null'));
        if ($path !== '') return $path;
    }
    return null;
}

$cc = gcc();
if ($cc === null) { echo "SKIP: no C compiler (gcc/cc/clang) available on this machine\n"; exit(0); }

$dir = sys_get_temp_dir() . '/hin_c_export_test_' . bin2hex(random_bytes(6));
mkdir($dir, 0700, true);

try {
    // Input validation.
    $threw = false;
    try { hinExportEmbeddedC(99, 1.0); } catch (InvalidArgumentException $e) { $threw = true; }
    check($threw, 'export: mrn outside 3..13 is rejected');

    foreach ([3, 5, 9, 13] as $mrn) {
        $y = 1.0;
        $c = hinExportEmbeddedC($mrn, $y, ['steps' => 128, 'status' => 'activo']);

        check(str_contains($c, '#define HIN_N ' . $mrn), "export mrn=$mrn: HIN_N matches");
        check(!preg_match('/\bmalloc\s*\(|\bfree\s*\(|\bcalloc\s*\(|\brealloc\s*\(/', $c), "export mrn=$mrn: no dynamic allocation");
        check(!preg_match('/\bprintf\s*\(|\bstdio\.h\b/', $c), "export mrn=$mrn: no stdio dependency (embedded-safe)");
        check(preg_match('/^#include <math\.h>$/m', $c) === 1, "export mrn=$mrn: only <math.h> is included");

        $topo = hinPrepare(hinTopologyBuild($mrn));
        $regions = count($topo['regions']);
        check(preg_match('/#define HIN_REGIONS ' . $regions . '\b/', $c) === 1, "export mrn=$mrn: regions follow 2*mrn-5 (NEURAL_ROADMAP.md 1.8)");

        $hPath = "$dir/hin_net_$mrn.h";
        file_put_contents($hPath, $c);

        // Cross-language correctness: compile the export, run it on a fixed input, and compare against
        // hinForward() computing the SAME default state/topology/input in PHP (float32 vs float64, so
        // allow a small epsilon).
        $x = [];
        for ($i = 0; $i < $mrn; $i++) $x[] = round(fmod($i * 0.37 + 0.05, 1.0), 3);
        $cMain = "#include <stdio.h>\n#include \"hin_net_$mrn.h\"\nint main(void){float x[HIN_N]={" . implode(',', array_map(fn($v) => $v . 'f', $x)) . "};printf(\"%.10f\\n\",hin_infer(x));return 0;}\n";
        file_put_contents("$dir/main_$mrn.c", $cMain);

        $compile = [];
        exec(escapeshellarg($cc) . " -std=c99 -Wall -Wextra -Os -o " . escapeshellarg("$dir/main_$mrn") . ' ' . escapeshellarg("$dir/main_$mrn.c") . ' -lm 2>&1', $compile, $compileStatus);
        check($compileStatus === 0 && $compile === [], "export mrn=$mrn: compiles clean with gcc -Wall -Wextra (no warnings)");

        $cOutput = trim((string)shell_exec(escapeshellarg("$dir/main_$mrn") . ' 2>&1'));
        $cProb = is_numeric($cOutput) ? (float)$cOutput : null;
        check($cProb !== null, "export mrn=$mrn: compiled binary runs and prints a number");

        $state = hinDefaultState($mrn, $regions);
        $phpForward = hinForward($state, $x, $topo);
        $diff = $cProb === null ? 1.0 : abs($cProb - $phpForward['p']);
        check($diff < 1e-5, "export mrn=$mrn: C inference matches hinForward() (diff=" . ($cProb === null ? 'n/a' : sprintf('%.2e', $diff)) . ')');
    }

    // API glue.
    [$apiStatus, $apiType, $apiBody, $apiFilename] = hinCExportHandle(['method' => 'GET', 'mrn' => '7', 'Ymrn' => '1.2', 'steps' => '64', 'status' => 'activo'], fn() => true);
    check($apiStatus === 200 && str_contains($apiType, 'text/x-chdr') && str_contains($apiBody, '#define HIN_N 7'), 'api export-c: valid request returns the C header');
    check($apiFilename === 'HIN-7mrn-1.2Ymrn.h', 'api export-c: filename follows hinFileName()');

    [$badStatus] = hinCExportHandle(['method' => 'GET', 'mrn' => '99', 'Ymrn' => '1'], fn() => true);
    check($badStatus === 400, 'api export-c: mrn outside 3..13 is rejected');

    [$methodStatus] = hinCExportHandle(['method' => 'POST', 'mrn' => '5', 'Ymrn' => '1'], fn() => true);
    check($methodStatus === 405, 'api export-c: only GET is allowed');

    [$rateStatus] = hinCExportHandle(['method' => 'GET', 'mrn' => '5', 'Ymrn' => '1'], fn() => false);
    check($rateStatus === 429, 'api export-c: exceeding the rate limit is refused');

    [, , $defaultedBody] = hinCExportHandle(['method' => 'GET', 'mrn' => '5', 'Ymrn' => '1', 'status' => 'yo-controlo-esto'], fn() => true);
    check(str_contains($defaultedBody, 'status = sin entrenar'), 'api export-c: an unknown status value falls back to the safe default, never passed through raw');

    echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
} finally {
    // Best-effort cleanup of the temp build dir.
    foreach (glob("$dir/*") ?: [] as $f) @unlink($f);
    @rmdir($dir);
}
exit($failed === 0 ? 0 : 1);
