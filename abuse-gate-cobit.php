<?php
/**
 * COBIT 4.1 (34 processes) view of the entry gate: every process is mapped to the control that covers it and to evidence that can be
 * checked mechanically (file, function, rule, test, doc). A self-assessment, not an audit or a certification. Data: config/abuse-gate-cobit.json.
 */
require_once __DIR__ . '/abuse-gate.php';

const GATE_COBIT_FILE = __DIR__ . '/config/abuse-gate-cobit.json';
const GATE_COBIT_IDS = ['PO1','PO2','PO3','PO4','PO5','PO6','PO7','PO8','PO9','PO10','AI1','AI2','AI3','AI4','AI5','AI6','AI7',
    'DS1','DS2','DS3','DS4','DS5','DS6','DS7','DS8','DS9','DS10','DS11','DS12','DS13','ME1','ME2','ME3','ME4'];

function gateCobitLoad(?string $file = null): array {
    $d = json_decode((string)@file_get_contents($file ?? GATE_COBIT_FILE), true);
    return is_array($d) ? $d : ['processes' => []];
}

/** @return string[] problems; empty = the map is complete and every piece of evidence exists. */
function gateCobitVerify(?array $map = null, ?array $rules = null, ?string $root = null): array {
    $map = $map ?? gateCobitLoad(); $rules = $rules ?? gateRules(); $root = $root ?? __DIR__;
    $bad = []; $seen = []; $ruleIds = array_column($rules['rules'], 'id');
    foreach ($map['processes'] ?? [] as $p) {
        $id = (string)($p['id'] ?? '?'); $seen[$id] = ($seen[$id] ?? 0) + 1;
        if (!in_array($id, GATE_COBIT_IDS, true)) { $bad[] = "$id: proceso desconocido"; continue; }
        $st = $p['status'] ?? '';
        if (!in_array($st, ['implemented', 'partial', 'gap', 'not_applicable'], true)) $bad[] = "$id: estado invalido";
        if (trim((string)($p['control'] ?? '')) === '') $bad[] = "$id: falta la descripcion del control";
        $ev = $p['evidence'] ?? [];
        if (in_array($st, ['implemented', 'partial'], true) && !$ev) $bad[] = "$id: $st sin evidencia";
        foreach ($ev as $e) {
            $t = $e['type'] ?? ''; $r = (string)($e['ref'] ?? '');
            $ok = match ($t) {
                'file', 'test' => is_file("$root/$r"),
                'function' => function_exists($r),
                'rule' => in_array($r, $ruleIds, true),
                'doc' => is_file("$root/" . $r),
                default => false,
            };
            if (!$ok) $bad[] = "$id: evidencia {$t} '$r' no existe";
        }
    }
    foreach (GATE_COBIT_IDS as $id) if (($seen[$id] ?? 0) !== 1) $bad[] = "$id: debe aparecer exactamente una vez";
    $byId = []; foreach ($map['processes'] ?? [] as $p) $byId[$p['id'] ?? ''] = $p;
    foreach ($rules['rules'] as $rule) {
        if (empty($rule['cobit'])) $bad[] = "regla {$rule['id']}: sin proceso COBIT";
        foreach ($rule['cobit'] ?? [] as $c) {
            $refs = array_column(array_filter($byId[$c]['evidence'] ?? [], fn($e) => ($e['type'] ?? '') === 'rule'), 'ref');
            if (!in_array($rule['id'], $refs, true)) $bad[] = "regla {$rule['id']} etiquetada $c, pero $c no la cita como evidencia";
        }
    }
    return $bad;
}

function gateCobitSummary(?array $map = null): array {
    $c = ['implemented' => 0, 'partial' => 0, 'gap' => 0, 'not_applicable' => 0];
    foreach (($map ?? gateCobitLoad())['processes'] as $p) $c[$p['status']]++;
    return $c;
}
