<?php
/** HIN -> TensorFlow.js / PyTorch / ONNX / TensorFlow Lite export: structural checks always, plus a full
 *  cross-runtime numeric check against hinForward() whenever the real verifier tool (node+tfjs,
 *  python+torch, onnxruntime, ai-edge-litert) happens to be available on this machine. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_MODEL_EXPORT_TEST', true);
require_once __DIR__ . '/../hin-export-lib.php';
require_once __DIR__ . '/../hin-tfjs-export.php';
require_once __DIR__ . '/../hin-torch-export.php';
require_once __DIR__ . '/../hin-onnx-export.php';
require_once __DIR__ . '/../hin-tflite-export.php';
require_once __DIR__ . '/../hin-model-export-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function which(string $bin): ?string { $p = trim((string)shell_exec('command -v ' . escapeshellarg($bin) . ' 2>/dev/null')); return $p !== '' ? $p : null; }

$dir = sys_get_temp_dir() . '/hin_model_export_test_' . bin2hex(random_bytes(6));
mkdir($dir, 0700, true);

// Verifier availability (all optional; skipped gracefully when absent -- never a failure).
$pyHasTorch = trim((string)shell_exec('python3 -c "import torch" 2>&1')) === '';
$pyHasOnnxruntime = trim((string)shell_exec('python3 -c "import onnxruntime" 2>&1')) === '';
$pyHasLitert = trim((string)shell_exec('python3 -c "from ai_edge_litert.interpreter import Interpreter" 2>&1')) === '';
$nodeHasTfjs = which('node') !== null && trim((string)shell_exec('node -e "require(\'@tensorflow/tfjs\')" 2>&1')) === '';

foreach ([3, 5, 9, 13] as $mrn) {
    $y = 1.0;
    $meta = ['steps' => 128, 'status' => 'activo'];
    [$topo, $state] = hinExportPrepare($mrn, $y);
    $x = [];
    for ($i = 0; $i < $mrn; $i++) $x[] = round(fmod($i * 0.37 + 0.05, 1.0), 3);
    check(hinLinearFormSelfCheck($topo, $state, $x), "mrn=$mrn: the two-layer reduction matches hinForward() exactly");
    $phpP = hinForward($state, $x, $topo)['p'];

    // --- TensorFlow.js ---
    $tfjs = hinExportTfjs($mrn, $y, $meta);
    $model = json_decode($tfjs['modelJson'], true);
    check(is_array($model) && ($model['format'] ?? null) === 'layers-model', "tfjs mrn=$mrn: model.json is valid layers-model JSON");
    $expectFloats = $mrn * count($topo['regions']) + count($topo['regions']) + 1;
    check(strlen($tfjs['weightsBin']) === $expectFloats * 4, "tfjs mrn=$mrn: weights.bin size matches kernel1+kernel2+bias (float32)");
    if ($nodeHasTfjs) {
        file_put_contents("$dir/model.json", $tfjs['modelJson']);
        file_put_contents("$dir/weights.bin", $tfjs['weightsBin']);
        $script = "const tf=require('@tensorflow/tfjs');const fs=require('fs');(async()=>{const mj=JSON.parse(fs.readFileSync('$dir/model.json','utf8'));const wd=fs.readFileSync('$dir/weights.bin');const ws=mj.weightsManifest[0].weights;const art={modelTopology:mj.modelTopology,weightSpecs:ws,weightData:wd.buffer.slice(wd.byteOffset,wd.byteOffset+wd.byteLength),format:mj.format};const m=await tf.loadLayersModel(tf.io.fromMemory(art));const x=tf.tensor2d([" . json_encode($x) . "]);const out=m.predict(x);console.log((await out.data())[0]);})();";
        file_put_contents("$dir/verify.js", $script);
        $out = trim((string)shell_exec('node ' . escapeshellarg("$dir/verify.js") . ' 2>/dev/null'));
        check(is_numeric($out) && abs((float)$out - $phpP) < 1e-5, "tfjs mrn=$mrn: real TensorFlow.js output matches hinForward() (got=$out)");
    } else {
        echo "  [SKIP] tfjs mrn=$mrn: numeric cross-check (no node + @tensorflow/tfjs on this machine)\n";
    }

    // --- PyTorch: real TorchScript .pt (what the "PyTorch" button/format=torch now ships) ---
    try {
        $ptBytes = hinExportTorchScript($mrn, $y);
        check(strlen($ptBytes) > 50, "torch .pt mrn=$mrn: produces a non-trivial file");
        if ($pyHasTorch) {
            file_put_contents("$dir/model_$mrn.pt", $ptBytes);
            $script = "import torch\nmodel=torch.jit.load('$dir/model_$mrn.pt')\nmodel.eval()\nx=torch.tensor([" . json_encode($x) . "],dtype=torch.float32)\nwith torch.no_grad():\n    p=model(x)\nprint(p.item())\n";
            file_put_contents("$dir/verify_pt_$mrn.py", $script);
            $out = trim((string)shell_exec('python3 ' . escapeshellarg("$dir/verify_pt_$mrn.py") . ' 2>/dev/null'));
            check(is_numeric($out) && abs((float)$out - $phpP) < 1e-5, "torch .pt mrn=$mrn: torch.jit.load() alone (no class code) matches hinForward() (got=$out)");
        } else {
            echo "  [SKIP] torch .pt mrn=$mrn: numeric cross-check (no torch installed on this machine)\n";
        }
    } catch (Throwable $e) {
        check(false, "torch .pt mrn=$mrn: export failed (" . $e->getMessage() . ') -- is `torch` installed for python3/opt-l8-hin-py?');
    }

    // --- PyTorch (inspectable source): .py module + weights.json, format=torch-src ---
    $torch = hinExportTorch($mrn, $y, $meta);
    file_put_contents("$dir/hin_model_$mrn.py", $torch['moduleSource']);
    exec('python3 -m py_compile ' . escapeshellarg("$dir/hin_model_$mrn.py") . ' 2>&1', $pyOut, $pyStatus);
    check($pyStatus === 0, "torch-src mrn=$mrn: exported .py module is valid Python");
    $weights = json_decode($torch['weightsJson'], true);
    check(is_array($weights) && $weights['hin_regions.weight']['shape'] === [count($topo['regions']), $mrn], "torch-src mrn=$mrn: weights.json shapes match nn.Linear convention (out,in)");
    if ($pyHasTorch) {
        file_put_contents("$dir/weights_$mrn.json", $torch['weightsJson']);
        $script = "import json,torch,importlib.util\nspec=importlib.util.spec_from_file_location('m','$dir/hin_model_$mrn.py')\nmod=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(mod)\nmodel=getattr(mod,'HIN{$mrn}mrn')()\nweights=json.load(open('$dir/weights_$mrn.json'))\nmodel.load_state_dict({k:torch.tensor(v['data'],dtype=torch.float32) for k,v in weights.items()})\nmodel.eval()\nx=torch.tensor([" . json_encode($x) . "],dtype=torch.float32)\nwith torch.no_grad():\n    p=model(x)\nprint(p.item())\n";
        file_put_contents("$dir/verify_$mrn.py", $script);
        $out = trim((string)shell_exec('python3 ' . escapeshellarg("$dir/verify_$mrn.py") . ' 2>&1'));
        check(is_numeric($out) && abs((float)$out - $phpP) < 1e-5, "torch-src mrn=$mrn: real PyTorch output matches hinForward() (got=$out)");
    } else {
        echo "  [SKIP] torch-src mrn=$mrn: numeric cross-check (no torch installed on this machine)\n";
    }

    // --- ONNX ---
    try {
        $onnxBytes = hinExportOnnx($mrn, $y);
        check(substr($onnxBytes, 0, 1) !== '' && strlen($onnxBytes) > 50, "onnx mrn=$mrn: produces a non-trivial .onnx file");
        if ($pyHasOnnxruntime) {
            file_put_contents("$dir/model_$mrn.onnx", $onnxBytes);
            $script = "import onnxruntime as ort, numpy as np, json\nsess=ort.InferenceSession('$dir/model_$mrn.onnx', providers=['CPUExecutionProvider'])\nx=np.array([" . json_encode($x) . "], dtype=np.float32)\nout=sess.run(None,{'input':x})\nprint(out[0][0][0])\n";
            file_put_contents("$dir/verify_onnx_$mrn.py", $script);
            $out = trim((string)shell_exec('python3 ' . escapeshellarg("$dir/verify_onnx_$mrn.py") . ' 2>&1'));
            check(is_numeric($out) && abs((float)$out - $phpP) < 1e-5, "onnx mrn=$mrn: real onnxruntime output matches hinForward() (got=$out)");
        } else {
            echo "  [SKIP] onnx mrn=$mrn: numeric cross-check (no onnxruntime on this machine)\n";
        }
    } catch (Throwable $e) {
        check(false, "onnx mrn=$mrn: export failed (" . $e->getMessage() . ') -- is `onnx` installed for python3/opt-l8-hin-py?');
    }

    // --- TensorFlow Lite ---
    try {
        $tfliteBytes = hinExportTflite($mrn, $y);
        check(strlen($tfliteBytes) > 50 && substr($tfliteBytes, 4, 4) === 'TFL3', "tflite mrn=$mrn: produces a .tflite file with the TFL3 identifier");
        if ($pyHasLitert) {
            file_put_contents("$dir/model_$mrn.tflite", $tfliteBytes);
            $script = "from ai_edge_litert.interpreter import Interpreter\nimport numpy as np\ninterp=Interpreter(model_path='$dir/model_$mrn.tflite')\ninterp.allocate_tensors()\ninp=interp.get_input_details()[0]\nout=interp.get_output_details()[0]\nx=np.array([" . json_encode($x) . "],dtype=np.float32)\ninterp.set_tensor(inp['index'],x)\ninterp.invoke()\nprint(interp.get_tensor(out['index'])[0][0])\n";
            file_put_contents("$dir/verify_tflite_$mrn.py", $script);
            $out = trim((string)shell_exec('python3 ' . escapeshellarg("$dir/verify_tflite_$mrn.py") . ' 2>&1 | tail -1'));
            check(is_numeric($out) && abs((float)$out - $phpP) < 1e-5, "tflite mrn=$mrn: real LiteRT output matches hinForward() (got=$out)");
        } else {
            echo "  [SKIP] tflite mrn=$mrn: numeric cross-check (no ai-edge-litert on this machine)\n";
        }
    } catch (Throwable $e) {
        check(false, "tflite mrn=$mrn: export failed (" . $e->getMessage() . ') -- is `flatbuffers`+`tflite` installed for python3/opt-l8-hin-py?');
    }
}

// API glue.
foreach (HIN_MODEL_EXPORT_FORMATS as $format) {
    [$status, $type, $body, $filename] = hinModelExportHandle(['method' => 'GET', 'format' => $format, 'mrn' => '5', 'Ymrn' => '1.0', 'steps' => '1', 'status' => 'activo'], fn() => true);
    check($status === 200 && strlen($body) > 0 && $filename !== null, "api export-model format=$format: returns 200 with a non-empty downloadable body");
}
[$badFormat] = hinModelExportHandle(['method' => 'GET', 'format' => 'keras', 'mrn' => '5', 'Ymrn' => '1'], fn() => true);
check($badFormat === 400, 'api export-model: an unknown format is rejected');
[$badMrn] = hinModelExportHandle(['method' => 'GET', 'format' => 'onnx', 'mrn' => '99', 'Ymrn' => '1'], fn() => true);
check($badMrn === 400, 'api export-model: mrn outside 3..13 is rejected');
[$methodStatus] = hinModelExportHandle(['method' => 'POST', 'format' => 'onnx', 'mrn' => '5', 'Ymrn' => '1'], fn() => true);
check($methodStatus === 405, 'api export-model: only GET is allowed');
[$rateStatus] = hinModelExportHandle(['method' => 'GET', 'format' => 'onnx', 'mrn' => '5', 'Ymrn' => '1'], fn() => false);
check($rateStatus === 429, 'api export-model: exceeding the rate limit is refused');

// Cleanup.
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
foreach ($it as $f) { $f->isDir() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
@rmdir($dir);

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
