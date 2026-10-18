<?php
declare(strict_types=1);

/**
 * Single self-contained export for a HIN network: ONE signed .zip (card.svg + hin-package.json) replacing
 * the old per-framework exports (TensorFlow.js/PyTorch/ONNX/TensorFlow Lite .pt/.onnx/.tflite, the C99
 * header, and the plain .hin.json) -- all of those described the SAME reduced two-layer network
 * (hinLinearForm(), hin-export-lib.php) in five-plus redundant files. hin-package.json documents it once,
 * in nine sections, signed with the platform's own ML-DSA-87 key (hin-card-sign.php) so the file is both
 * self-describing and tamper-evident.
 */
require_once __DIR__ . '/hin-export-lib.php';
require_once __DIR__ . '/hin-card-sign.php'; // hinCardKeypair()/hinCardRunPy(): reuse the platform's ML-DSA-87 keypair.

/** Zips $files (['published/name' => bytes]) into a string, using a temp file (ZipArchive needs a real path). */
function hinPackageZip(array $files): string {
    $tmp = tempnam(sys_get_temp_dir(), 'hinpkg_');
    $zip = new ZipArchive();
    if ($zip->open($tmp, ZipArchive::OVERWRITE) !== true) { @unlink($tmp); throw new RuntimeException('hin_package_zip_open_failed'); }
    foreach ($files as $name => $bytes) $zip->addFromString($name, $bytes);
    $zip->close();
    $data = (string)file_get_contents($tmp);
    @unlink($tmp);
    return $data;
}

/** A plain-text branded card, no external asset: same information as the in-app card preview (CardBody,
 *  HinFactoryTool.jsx), rendered server-side so the zip never depends on a client-only asset/QR engine. */
function hinPackageCardSvg(int $mrn, float $y, int $steps, string $status, int $regions): string {
    $W = 320; $H = 180; $PAD = 18;
    $esc = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES | ENT_XML1);
    $name = hinName($mrn, $y);
    $lines = [
        '<tspan fill="#9aa0ab" font-style="italic">// ' . $esc($name) . '</tspan>',
        '<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">nodes</tspan>(' . $mrn . ');',
        '<tspan fill="#9aa0ab" font-style="italic">// ' . $steps . ' pasos &#183; ' . $regions . ' regiones</tspan>',
        '<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">status</tspan>(<tspan fill="#c2693f">\'' . $esc($status) . '\'</tspan>);',
    ];
    $y0 = $PAD + 34; $lh = 17;
    $text = '';
    foreach ($lines as $i => $line) {
        $text .= '<text x="' . $PAD . '" y="' . ($y0 + $i * $lh) . '" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="11">' . $line . "</text>\n";
    }
    $badgeX = $W - $PAD - 34; $badgeY = $PAD - 2; $badgeCx = $W - $PAD - 17; $badgeTy = $PAD + 10.5;
    $Wm1 = $W - 1; $Hm1 = $H - 1;
    return <<<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {$W} {$H}" width="{$W}" height="{$H}" role="img" aria-label="Tarjeta {$esc($name)}">
<title>{$esc($name)}</title>
<rect x="0.5" y="0.5" width="{$Wm1}" height="{$Hm1}" rx="16" fill="#ffffff" stroke="#e2e8f0" />
<text x="{$PAD}" y="{$PAD}" font-family="system-ui,sans-serif" font-size="12" font-weight="700" letter-spacing="0.4" fill="#0f172a">HASHCOD</text>
<rect x="{$badgeX}" y="{$badgeY}" width="34" height="18" rx="9" fill="#f1f5f9" />
<text x="{$badgeCx}" y="{$badgeTy}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="700" letter-spacing="0.4" fill="#0f172a">HIN</text>
{$text}
</svg>
SVG;
}

/** Exact bytes signed: the package with its own (not-yet-filled) signature/integrity_hash fields removed. */
function hinPackageCanonical(array $pkg): string {
    $p = $pkg; $p['signature'] = null; $p['integrity_hash'] = null;
    return (string)json_encode($p, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

/** Validates an externally-supplied state (e.g. the real trained/pruned weights from /api/hin/train) has
 *  exactly the shape hinDefaultState($mrn, $regions) would: w has $mrn entries, v has $regions, b is a
 *  finite number, every value within the network's allowed range (hinClip($y)). Never trusts shape/range
 *  blindly -- a malformed state here would otherwise corrupt a SIGNED package. */
function hinPackageStateOk($state, int $mrn, int $regions, float $y): bool {
    if (!is_array($state)) return false;
    $w = $state['w'] ?? null; $v = $state['v'] ?? null; $b = $state['b'] ?? null;
    if (!is_array($w) || count($w) !== $mrn || !is_array($v) || count($v) !== $regions) return false;
    if (!is_numeric($b) || !is_finite((float)$b)) return false;
    $clip = hinClip($y) + 1e-3;
    foreach (array_merge(array_values($w), array_values($v), [$b]) as $p) {
        if (!is_numeric($p) || !is_finite((float)$p) || abs((float)$p) > $clip) return false;
    }
    return true;
}

/**
 * Builds the signed nine-section package (in the required order: header, manifest, neural_graph,
 * tensor_metadata, weights, quantization, runtime_requirements, signature, integrity_hash) plus the card
 * SVG, then zips them. Stateless: nothing is persisted (unlike hin-card-sign.php's activatable cards),
 * this is a pure export -- the signature is still a real ML-DSA-87 signature over the exact package bytes,
 * just not stored/scannable.
 *
 * $state, when given, carries the REAL trained/pruned parameters from /api/hin/train (hinTrainHandle's
 * response); without it the package ships hinDefaultState()'s freshly-initialized (untrained) parameters,
 * same as before. This matters: the untrained default (w=1, v=0.1 per region, b=0) makes every region's
 * tanh() non-negative and every v non-negative, so logit >= 0 and p >= 0.5 for ANY non-negative input --
 * an untrained export can never classify anything as "negative". Train first (the Entrenar step) and that
 * trained state flows into the export instead.
 *
 * @return array{zip: string, filename: string}
 */
function hinPackageBuild(int $mrn, float $y, int $steps, string $status, $state = null): array {
    if (!hinRangesOk($mrn, $y)) throw new InvalidArgumentException('hin_out_of_range');
    if ($steps < 0 || $steps > 10_000_000) throw new InvalidArgumentException('hin_steps_out_of_range');
    $status = hinExportSafeStatus($status);

    $topo = hinPrepare(hinTopologyBuild($mrn));
    $regions = count($topo['regions']);
    if ($state !== null) {
        if (!hinPackageStateOk($state, $mrn, $regions, $y)) throw new InvalidArgumentException('hin_package_state_invalid');
        $trained = true;
    } else {
        $state = hinDefaultState($mrn, $regions);
        $trained = false;
    }
    $lf = hinLinearForm($topo, $state);
    $n = $lf['n'];
    $name = hinName($mrn, $y); $file = hinFileName($mrn, $y);

    $w = array_map(fn($x) => round((float)$x, 6), $state['w']);
    $v = array_map(fn($x) => round($x, 6), $lf['v']);

    $nodes = array_map(fn($nd) => ['id' => $nd['id'], 'x' => $nd['x'], 'y' => $nd['y'], 'label' => $nd['label']], $topo['nodes']);
    $edges = array_map(fn($e) => ['from' => $e[0], 'to' => $e[1]], $topo['edges']);
    $regionsOut = array_map(fn($r) => [
        'key' => $r['key'], 'cycle' => $r['cycle'],
        'edges' => array_map(fn($e) => ['from' => $e[0], 'to' => $e[1], 'weight' => round($e[2], 6)], $r['edges']),
    ], $topo['regions']);

    $pkg = [
        'header' => [
            'format' => 'hin-package-1',
            'generator' => 'Hashcod Codespace hin-lib.php',
            'created_at' => gmdate('c'),
            'name' => $name,
            'file' => $file,
        ],
        'manifest' => [
            'files' => ['card.svg', 'hin-package.json'],
            'mrn' => $mrn, 'Ymrn' => $y, 'regions' => $regions, 'steps' => $steps, 'status' => $status,
            'trained' => $trained, 'params_total' => $n + $regions + 1,
        ],
        'neural_graph' => [
            'description' => 'Planar-graph HIN reduced to two dense layers (see hin-export-lib.php): ' .
                'A[k][i] = sum over this region\'s edges (a,b,weight) where i in {a,b} of 0.5*weight*w[i] ' .
                '(w and each edge\'s weight are both in weights/neural_graph below -- A is NOT stored, ' .
                'rebuild it once from them instead of carrying a redundant dense copy); then ' .
                'z = A @ x, s = tanh(z), logit = b + v . s, p = sigmoid(logit).',
            'nodes' => $nodes,
            'edges' => $edges,
            'regions' => $regionsOut,
            'ops' => [
                ['op' => 'reduce_region', 'name' => 'region_reduce', 'input' => 'x', 'weight' => 'w', 'note' => 'folds node weights + edge geometry into A (see description above), then A @ x', 'output' => 'z', 'output_shape' => [$regions]],
                ['op' => 'tanh', 'input' => 'z', 'output' => 's'],
                ['op' => 'matmul_add_bias', 'input' => 's', 'weight' => 'v', 'bias' => 'b', 'output' => 'logit'],
                ['op' => 'sigmoid', 'input' => 'logit', 'output' => 'p'],
            ],
        ],
        'tensor_metadata' => [
            'input' => ['name' => 'x', 'shape' => [$n], 'dtype' => 'float32', 'range' => [0, 1]],
            'w' => ['name' => 'w', 'shape' => [$n], 'dtype' => 'float32', 'role' => 'per-node weight (A is derived from this + topology, see neural_graph)'],
            'A' => ['name' => 'A', 'shape' => [$regions, $n], 'dtype' => 'float32', 'role' => 'node->region reduction weight', 'stored' => false],
            'v' => ['name' => 'v', 'shape' => [$regions], 'dtype' => 'float32', 'role' => 'region->output weight'],
            'b' => ['name' => 'b', 'shape' => [1], 'dtype' => 'float32', 'role' => 'output bias'],
            'output' => ['name' => 'p', 'shape' => [1], 'dtype' => 'float32', 'range' => [0, 1]],
        ],
        'weights' => [
            'dtype' => 'float32',
            'trained' => $trained,
            'w' => $w, // per-node; A (shape [regions,n]) is derived from this + neural_graph, not stored (dedup)
            'v' => $v,
            'b' => round((float)$lf['b'], 6),
        ],
        'quantization' => [
            'scheme' => 'none',
            'dtype' => 'float32',
            'bits' => 32,
            'note' => 'exported at full precision; apply post-training quantization downstream if a target needs int8/float16',
        ],
        'runtime_requirements' => [
            'ops_required' => ['matmul', 'tanh', 'add', 'sigmoid'],
            'params_total' => $n + $regions + 1,
            'min_requirements' => 'IEEE-754 single-precision float arithmetic, no dynamic memory required',
            'compatible_with' => ['TensorFlow.js', 'PyTorch', 'ONNX Runtime', 'TensorFlow Lite', 'plain C/C++'],
            'reference' => 'two Dense/Linear/Gemm layers: (n -> regions, tanh, no bias) then (regions -> 1, sigmoid, bias)',
        ],
        'signature' => null,
        'integrity_hash' => null,
    ];

    $canonical = hinPackageCanonical($pkg);
    $kp = hinCardKeypair();
    $signed = hinCardRunPy(['sign-json'], (string)json_encode([
        'secret_key_b64' => $kp['secret_key_b64'],
        'message' => $canonical,
    ], JSON_UNESCAPED_SLASHES));
    if (!is_array($signed) || empty($signed['ok']) || !is_string($signed['signature_b64'] ?? null)) {
        throw new RuntimeException('hin_package_sign_failed');
    }
    $pkg['signature'] = [
        'algorithm' => 'ML-DSA-87',
        'public_key_b64' => $kp['public_key_b64'],
        'signature_b64' => $signed['signature_b64'],
        'signed_at' => gmdate('c'),
    ];
    // Integrity hash covers content+signature (everything but itself), chaining content -> signature -> hash.
    $signedBytes = (string)json_encode($pkg, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE); // integrity_hash is still null here
    $pkg['integrity_hash'] = ['algorithm' => 'sha256', 'value' => hash('sha256', $signedBytes)];

    $svg = hinPackageCardSvg($mrn, $y, $steps, $status, $regions);
    $zip = hinPackageZip([
        'card.svg' => $svg,
        'hin-package.json' => (string)json_encode($pkg, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
    ]);

    return ['zip' => $zip, 'filename' => $file . '-package.zip'];
}
