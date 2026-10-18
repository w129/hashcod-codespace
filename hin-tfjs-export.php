<?php
declare(strict_types=1);

/**
 * Exports a HIN network as a real TensorFlow.js LayersModel: model.json (Keras Sequential config +
 * weights manifest) plus a flat float32 weights.bin, loadable in any browser or Node with
 * `tf.loadLayersModel(...)` -- no server-side TensorFlow/Python needed, since the LayersModel format is
 * plain JSON + a binary blob (not a compiled graph format like .tflite).
 *
 * Architecture (see hin-export-lib.php for why this is exact): Dense(HIN_N -> HIN_REGIONS, tanh, no bias)
 * then Dense(HIN_REGIONS -> 1, sigmoid, bias). Keras/tfjs Dense kernels are [input_dim, units] (output_j =
 * sum_i x_i * kernel[i][j]), so the exported kernel1 is the TRANSPOSE of hinLinearForm()'s A matrix.
 */
require_once __DIR__ . '/hin-export-lib.php';

/** @return array{modelJson: string, weightsBin: string} */
function hinExportTfjs(int $mrn, float $y, array $meta = []): array {
    [$topo, $state] = hinExportPrepare($mrn, $y);
    $lf = hinLinearForm($topo, $state);
    $n = $lf['n'];
    $regions = $lf['regions'];

    $steps = isset($meta['steps']) ? (int)$meta['steps'] : 0;
    $status = hinExportSafeStatus(isset($meta['status']) && is_string($meta['status']) ? $meta['status'] : 'sin entrenar');
    $modelName = 'hin_' . $mrn . 'mrn_' . str_replace('.', '_', hinNumber($y)) . 'ymrn';

    // kernel1[i][j] = A[j][i] (transpose), flattened row-major [HIN_N][HIN_REGIONS].
    $kernel1 = [];
    for ($i = 0; $i < $n; $i++) {
        for ($j = 0; $j < $regions; $j++) $kernel1[] = $lf['A'][$j][$i];
    }
    $kernel2 = $lf['v'];                 // [HIN_REGIONS][1], already column-major-compatible as a flat list of 1-wide rows.
    $bias2 = [$lf['b']];

    $weightsBin = pack('g*', ...array_merge($kernel1, $kernel2, $bias2)); // 'g' = little-endian float32.

    $modelTopology = [
        'keras_version' => '2.15.0',
        'backend' => 'tensorflow',
        'model_config' => [
            'class_name' => 'Sequential',
            'config' => [
                'name' => $modelName,
                'layers' => [
                    ['class_name' => 'InputLayer', 'config' => ['batch_input_shape' => [null, $n], 'dtype' => 'float32', 'name' => 'hin_input']],
                    ['class_name' => 'Dense', 'config' => [
                        'name' => 'hin_regions', 'trainable' => true, 'dtype' => 'float32',
                        'units' => $regions, 'activation' => 'tanh', 'use_bias' => false,
                        'kernel_initializer' => ['class_name' => 'Zeros', 'config' => []],
                    ]],
                    ['class_name' => 'Dense', 'config' => [
                        'name' => 'hin_output', 'trainable' => true, 'dtype' => 'float32',
                        'units' => 1, 'activation' => 'sigmoid', 'use_bias' => true,
                        'kernel_initializer' => ['class_name' => 'Zeros', 'config' => []],
                        'bias_initializer' => ['class_name' => 'Zeros', 'config' => []],
                    ]],
                ],
            ],
        ],
    ];

    $model = [
        'format' => 'layers-model',
        'generatedBy' => 'Hashcod Codespace hin-lib.php (HIN ' . $mrn . 'mrn ' . hinNumber($y) . 'Ymrn, ' . $steps . ' pasos, ' . $status . ')',
        'convertedBy' => null,
        'modelTopology' => $modelTopology,
        'weightsManifest' => [[
            'paths' => ['weights.bin'],
            'weights' => [
                ['name' => 'hin_regions/kernel', 'shape' => [$n, $regions], 'dtype' => 'float32'],
                ['name' => 'hin_output/kernel', 'shape' => [$regions, 1], 'dtype' => 'float32'],
                ['name' => 'hin_output/bias', 'shape' => [1], 'dtype' => 'float32'],
            ],
        ]],
    ];

    return ['modelJson' => (string)json_encode($model, JSON_UNESCAPED_SLASHES), 'weightsBin' => $weightsBin];
}
