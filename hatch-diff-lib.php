<?php
declare(strict_types=1);

// Same line-based LCS diff as center-empty-state-build/hatch-diff.js, ported to PHP so the public share
// page (no JS) can render the identical diff a visitor would see in the app.
function hatchDiffLines(string $oldText, string $newText): array {
    $oldLines = explode("\n", $oldText);
    $newLines = explode("\n", $newText);
    $n = count($oldLines);
    $m = count($newLines);

    if ($n * $m > 4000000) {
        $rows = [];
        $oldLineNo = 1;
        foreach ($oldLines as $line) { $rows[] = ['type' => 'remove', 'text' => $line, 'oldLine' => $oldLineNo++, 'newLine' => null]; }
        $newLineNo = 1;
        foreach ($newLines as $line) { $rows[] = ['type' => 'add', 'text' => $line, 'oldLine' => null, 'newLine' => $newLineNo++]; }
        return $rows;
    }

    $dp = array_fill(0, $n + 1, null);
    for ($i = 0; $i <= $n; $i++) $dp[$i] = array_fill(0, $m + 1, 0);
    for ($i = $n - 1; $i >= 0; $i--) {
        for ($j = $m - 1; $j >= 0; $j--) {
            $dp[$i][$j] = $oldLines[$i] === $newLines[$j] ? $dp[$i + 1][$j + 1] + 1 : max($dp[$i + 1][$j], $dp[$i][$j + 1]);
        }
    }

    $rows = [];
    $i = 0; $j = 0; $oldLineNo = 1; $newLineNo = 1;
    while ($i < $n && $j < $m) {
        if ($oldLines[$i] === $newLines[$j]) {
            $rows[] = ['type' => 'unchanged', 'text' => $oldLines[$i], 'oldLine' => $oldLineNo++, 'newLine' => $newLineNo++];
            $i++; $j++;
        } elseif ($dp[$i + 1][$j] >= $dp[$i][$j + 1]) {
            $rows[] = ['type' => 'remove', 'text' => $oldLines[$i], 'oldLine' => $oldLineNo++, 'newLine' => null];
            $i++;
        } else {
            $rows[] = ['type' => 'add', 'text' => $newLines[$j], 'oldLine' => null, 'newLine' => $newLineNo++];
            $j++;
        }
    }
    while ($i < $n) { $rows[] = ['type' => 'remove', 'text' => $oldLines[$i], 'oldLine' => $oldLineNo++, 'newLine' => null]; $i++; }
    while ($j < $m) { $rows[] = ['type' => 'add', 'text' => $newLines[$j], 'oldLine' => null, 'newLine' => $newLineNo++]; $j++; }
    return $rows;
}

function hatchDiffStats(array $rows): array {
    $added = 0; $removed = 0;
    foreach ($rows as $row) { if ($row['type'] === 'add') $added++; elseif ($row['type'] === 'remove') $removed++; }
    return ['added' => $added, 'removed' => $removed];
}
