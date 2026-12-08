<?php
declare(strict_types=1);

/**
 * QSL / SIL-188 — Sistema de Identificador de Líneas (Vector & Functional Mathematics Engine).
 *
 * Generates a unique, cryptographically bound horizontal-line identifier and user label for every
 * constancia using complex vector space C^4 projections and functional Fourier-basis partitioning:
 *
 *  1. Complex vector state z = (z_1, z_2, z_3, z_4) in C^4 derived from SHA3-512 over
 *     (number, digest, merkleRoot, holderName, assetName, validFrom, 128-bit CSPRNG nonce).
 *  2. Hermitian L2 norm ||z||_2 = sqrt(sum |z_k|^2) and aggregate phase Phi(z) = sum arg(z_k) mod 2pi.
 *  3. Functional operator f_j(x) = Re(sum_{k=1..4} z_k * exp(i * (2pi * (k + j) * x + phi_j)))
 *     evaluated across N = 24 discrete horizontal unit blocks (bq) for L in {2, 3, 4} tracks.
 *  4. SIL-188 block formula: "{L}/{S} = {L*S}bq/{G}"
 *       - L: number of horizontal line tracks (2, 3, or 4)
 *       - S: number of segments/separations in the bottom base track (>= 2)
 *       - L*S bq: vertical product in block units (bq)
 *       - G: total segment groups across upper tracks
 *  5. 3-step variable label derivation:
 *       - Step 1: Function name ("QSL Sistema Identificador Lineas " + assetName)
 *       - Step 2: Initials of each word (e.g. QSIL...)
 *       - Step 3: "-" + YYYYMMDD + status ("V" validado / "D" denegado) + vector tag
 */

const QSL_SIL188_PROTOCOL = 'QSL-SIL-188/v1';
const QSL_GRID_BLOCKS = 24;

/** Step 1 & 2: extracts uppercase ASCII initials from each word of the function + asset name. */
function qslLabelInitials(string $assetName, string $holderName = ''): string {
    $source = 'QSL ' . $assetName . ' ' . $holderName;
    // Fold common Spanish accented letters to ASCII before extracting initials
    $folded = strtr($source, [
        'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u', 'ñ' => 'n',
        'Á' => 'A', 'É' => 'E', 'Í' => 'I', 'Ó' => 'O', 'Ú' => 'U', 'Ü' => 'U', 'Ñ' => 'N',
    ]);
    $words = preg_split('/[^A-Za-z0-9]+/', trim($folded), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $initials = 'QSL';
    foreach (array_slice($words, 1) as $w) {
        $ch = strtoupper($w[0]);
        if (ctype_alpha($ch)) {
            $initials .= $ch;
            if (strlen($initials) >= 6) break;
        }
    }
    return $initials;
}

/**
 * Projects a functional Fourier-basis wave f_j(x) over N = 24 discrete bq cells into
 * contiguous horizontal segments [[startBq, endBq], ...] with guaranteed clean gaps.
 *
 * @param array<int, array{re:float, im:float}> $z4
 * @return array<int, array{0:int, 1:int}>
 */
function qslProjectTrack(array $z4, int $trackIndex, float $phaseOffset, int $minSegments, int $maxSegments): array {
    $N = QSL_GRID_BLOCKS;
    $values = [];
    for ($cell = 0; $cell < $N; $cell++) {
        $x = ($cell + 0.5) / $N;
        $sum = 0.0;
        foreach ($z4 as $k => $zk) {
            $freq = 2.0 * M_PI * ($k + 1 + $trackIndex) * $x + $phaseOffset;
            // Re(z_k * e^{i * freq}) = re * cos(freq) - im * sin(freq)
            $sum += $zk['re'] * cos($freq) - $zk['im'] * sin($freq);
        }
        $values[$cell] = $sum;
    }

    // Determine dynamic threshold from median so each track has balanced filled & gap bq blocks
    $sorted = $values;
    sort($sorted);
    $threshold = $sorted[(int)floor($N * 0.36)];

    $mask = [];
    for ($cell = 0; $cell < $N; $cell++) {
        $mask[$cell] = $values[$cell] >= $threshold;
    }

    // Extract contiguous [start, end) segments in bq coordinates
    $extract = static function (array $bits) use ($N): array {
        $segs = [];
        $in = false;
        $start = 0;
        for ($i = 0; $i < $N; $i++) {
            if ($bits[$i] && !$in) { $in = true; $start = $i; }
            elseif (!$bits[$i] && $in) { $segs[] = [$start, $i]; $in = false; }
        }
        if ($in) $segs[] = [$start, $N];
        return $segs;
    };

    $segments = $extract($mask);

    // If too few segments, split the longest segment at its local functional minimum
    while (count($segments) < $minSegments) {
        $longestIdx = 0;
        $longestLen = -1;
        foreach ($segments as $idx => [$s, $e]) {
            if (($e - $s) > $longestLen) { $longestLen = $e - $s; $longestIdx = $idx; }
        }
        if ($longestLen < 3) break;
        [$s, $e] = $segments[$longestIdx];
        $cut = $s + 1;
        $minVal = $values[$cut];
        for ($c = $s + 1; $c < $e - 1; $c++) {
            if ($values[$c] < $minVal) { $minVal = $values[$c]; $cut = $c; }
        }
        $mask[$cut] = false;
        $segments = $extract($mask);
    }

    // If too many segments, bridge the narrowest gap
    while (count($segments) > $maxSegments && count($segments) > 1) {
        $bestGapIdx = 0;
        $bestGapLen = $N;
        for ($i = 0; $i < count($segments) - 1; $i++) {
            $gap = $segments[$i + 1][0] - $segments[$i][1];
            if ($gap < $bestGapLen) { $bestGapLen = $gap; $bestGapIdx = $i; }
        }
        for ($c = $segments[$bestGapIdx][1]; $c < $segments[$bestGapIdx + 1][0]; $c++) {
            $mask[$c] = true;
        }
        $segments = $extract($mask);
    }

    // Ensure non-empty fallback
    if ($segments === []) {
        $segments = [[0, 10], [12, 24]];
    }
    return $segments;
}

/**
 * Generates a unique, cryptographically signed QSL / SIL-188 vector line structure and user label.
 *
 * @return array{
 *   protocol:string, label:string, status:string, formula:string,
 *   lines:int, separations:int, blocks:int, upperGroups:int,
 *   norm:float, phaseRad:float, vectorFp:string, gridBlocks:int,
 *   tracks:array<int, array<int, array{0:int, 1:int}>>
 * }
 */
function qslGenerate(
    string $number,
    string $digest,
    ?string $merkleRoot,
    string $holderName,
    string $assetName,
    string $validFrom,
    string $secretKey,
    string $status = 'V'
): array {
    $status = $status === 'D' ? 'D' : 'V';
    $nonce = bin2hex(random_bytes(16)); // 128-bit CSPRNG nonce guarantees uniqueness across every account & issuance
    $canonical = "qsl-sil188-v1|{$number}|{$digest}|" . ($merkleRoot ?? '') . "|{$holderName}|{$assetName}|{$validFrom}|{$nonce}";

    $macKey = hash_hmac('sha256', 'hashcod|constancia|qsl-sil188|v1', $secretKey, true);
    $entropy = hash_hmac('sha3-512', $canonical, $macKey, true); // 64 bytes = 512 bits
    $vectorFp = strtoupper(substr(hash('sha3-256', $entropy), 0, 16));

    // Build complex vector z in C^4 from first 16 bytes (8 signed 16-bit normalized coordinates)
    $z4 = [];
    $normSq = 0.0;
    $phaseSum = 0.0;
    for ($k = 0; $k < 4; $k++) {
        $rawRe = unpack('n', substr($entropy, $k * 4, 2))[1];
        $rawIm = unpack('n', substr($entropy, $k * 4 + 2, 2))[1];
        $re = ($rawRe / 32767.5) - 1.0;
        $im = ($rawIm / 32767.5) - 1.0;
        if (abs($re) < 0.08 && abs($im) < 0.08) $re = 0.35;
        $z4[] = ['re' => $re, 'im' => $im];
        $normSq += $re * $re + $im * $im;
        $phaseSum += atan2($im, $re);
    }
    $norm = round(sqrt($normSq), 4);
    $phaseRad = round(fmod($phaseSum + 8.0 * M_PI, 2.0 * M_PI), 4);

    // Number of horizontal line tracks L in {2, 3, 4}
    $lines = 2 + (ord($entropy[16]) % 3);

    $tracks = [];
    $upperGroups = 0;
    for ($j = 0; $j < $lines; $j++) {
        $isBase = ($j === $lines - 1);
        $phaseOffset = (ord($entropy[17 + $j]) / 255.0) * 2.0 * M_PI + $phaseRad * ($j + 1) * 0.37;
        $minSeg = $isBase ? 2 : 1;
        $maxSeg = $isBase ? 6 : 4;
        $track = qslProjectTrack($z4, $j + 1, $phaseOffset, $minSeg, $maxSeg);
        $tracks[] = $track;
        if (!$isBase) $upperGroups += count($track);
    }

    $separations = count($tracks[$lines - 1]); // base (bottom) track separations
    $blocks = $lines * $separations;           // SIL-188 vertical product in bq
    $upperGroups = max(1, $upperGroups);
    $formula = "{$lines}/{$separations} = {$blocks}bq/{$upperGroups}";

    // 3-step label: <INITIALS>-<YYYYMMDD><V|D>-<L>S<S>-<6-hex-fp>
    $ts = strtotime($validFrom) ?: time();
    $datePart = gmdate('Ymd', $ts);
    $initials = qslLabelInitials($assetName, $holderName);
    $label = "{$initials}-{$datePart}{$status}-{$lines}S{$separations}-" . substr($vectorFp, 0, 6);

    return [
        'protocol' => QSL_SIL188_PROTOCOL,
        'label' => $label,
        'status' => $status,
        'formula' => $formula,
        'lines' => $lines,
        'separations' => $separations,
        'blocks' => $blocks,
        'upperGroups' => $upperGroups,
        'norm' => sprintf('%.4f', $norm),
        'phaseRad' => sprintf('%.4f', $phaseRad),
        'vectorFp' => $vectorFp,
        'gridBlocks' => QSL_GRID_BLOCKS,
        'tracks' => $tracks,
    ];
}
