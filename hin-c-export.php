<?php
declare(strict_types=1);

/**
 * Exports a HIN mini neural network (hin-lib.php) as a single, self-contained, dependency-free C header:
 * static const arrays for the topology/weights plus a tiny inline forward-pass function, no malloc/free,
 * no dynamic graph construction at runtime -- built for microcontrollers / embedded / IoT targets (AVR,
 * ARM Cortex-M, ESP8266/ESP32, ...) where flash and RAM are measured in kilobytes.
 *
 * hinTopologyBuild() only ever subdivides a face into 3 triangles, so every region in a HIN network has
 * EXACTLY 3 edges -- that is what lets the exported layout be fixed-size arrays instead of ragged ones.
 */
require_once __DIR__ . '/hin-lib.php';

function hinCExportSanityCheckTriangular(array $topo): void {
    foreach ($topo['regions'] as $r) {
        if (count($r['cycle']) !== 3) throw new RuntimeException('hin_c_export_non_triangular_region');
    }
}

/** @return string a complete, compilable C99 header (include-guarded, no .c companion needed). */
function hinExportEmbeddedC(int $mrn, float $y, array $meta = []): string {
    if (!hinRangesOk($mrn, $y)) throw new InvalidArgumentException('hin_out_of_range');

    $topo = hinPrepare(hinTopologyBuild($mrn));
    hinCExportSanityCheckTriangular($topo);
    $regions = count($topo['regions']);
    $state = hinDefaultState($mrn, $regions);

    $name = hinName($mrn, $y);
    $guard = 'HIN_' . $mrn . 'MRN_' . str_replace('.', '_', hinNumber($y)) . 'YMRN_H';
    $steps = isset($meta['steps']) ? (int)$meta['steps'] : 0;
    $status = isset($meta['status']) && is_string($meta['status']) ? $meta['status'] : 'sin entrenar';
    // Fixed camera-ready names for a C comment: hinName()/hinNumber() only ever emit digits, '.', spaces
    // and the literal words below, so there is nothing here that needs escaping out of a /* */ comment.
    $statusSafe = preg_replace('/[^a-z ]/', '', $status) ?: 'sin entrenar';

    $cFloat = fn($v) => sprintf('%.8ff', (float)$v);

    $w = '{ ' . implode(', ', array_map($cFloat, $state['w'])) . ' }';
    $v = '{ ' . implode(', ', array_map($cFloat, $state['v'])) . ' }';

    $regionLines = [];
    foreach ($topo['regions'] as $r) {
        $edges = array_map(fn($e) => sprintf('{%d,%d,%s}', $e[0], $e[1], $cFloat($e[2])), $r['edges']);
        $regionLines[] = '  { ' . implode(', ', $edges) . ' },';
    }
    $regionsBlock = implode("\n", $regionLines);

    return <<<C
/* {$name} -- exported HIN mini neural network (Hashcod Codespace, hin-lib.php).
 * mrn (nodes) = {$mrn}, regions = {$regions}, training steps = {$steps}, status = {$statusSafe}
 * Self-contained C99, no malloc/free, no dynamic topology construction: every value below is a
 * compile-time constant, safe for microcontrollers / embedded / IoT targets (AVR, ARM Cortex-M,
 * ESP8266/ESP32, ...). Only standard <math.h> (tanhf/expf) is required.
 *
 * This network is UNTRAINED (freshly initialized parameters): w=1.0 per node, v=0.1 per region, b=0.
 * Re-export after training to ship the trained weights instead.
 */
#ifndef {$guard}
#define {$guard}

#include <math.h>

#define HIN_N {$mrn}
#define HIN_REGIONS {$regions}

typedef struct { unsigned char a, b; float w; } hin_edge_t;

static const float HIN_W[HIN_N] = {$w};
static const float HIN_V[HIN_REGIONS] = {$v};
static const float HIN_B = {$cFloat($state['b'])};

/* Every region is a triangle (3 edges): a,b = node indices; w = that edge's share of the region's
 * perimeter (precomputed so the forward pass needs no sqrt/division at inference time). */
static const hin_edge_t HIN_REGION_EDGES[HIN_REGIONS][3] = {
{$regionsBlock}
};

static inline float hin_sigmoid(float z) {
    return z >= 0.0f ? 1.0f / (1.0f + expf(-z)) : expf(z) / (1.0f + expf(z));
}

/* Forward pass: identical math to hinForward() in hin-lib.php. x[] has HIN_N entries in [0,1]. */
static inline float hin_infer(const float x[HIN_N]) {
    float logit = HIN_B;
    for (int k = 0; k < HIN_REGIONS; k++) {
        float z = 0.0f;
        for (int e = 0; e < 3; e++) {
            unsigned char a = HIN_REGION_EDGES[k][e].a, b = HIN_REGION_EDGES[k][e].b;
            float Lw = HIN_REGION_EDGES[k][e].w;
            z += 0.5f * (HIN_W[a] * x[a] + HIN_W[b] * x[b]) * Lw;
        }
        logit += HIN_V[k] * tanhf(z);
    }
    return hin_sigmoid(logit);
}

#endif /* {$guard} */
C;
}
