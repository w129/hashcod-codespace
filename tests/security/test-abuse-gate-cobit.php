<?php
// COBIT 4.1 map of the entry gate: 34 processes, real evidence, rules tagged and cited both ways, doc complete.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
putenv('L8_ABUSE_GATE_KEY=k');
require $root . '/abuse-gate-cobit.php';

$map = gateCobitLoad(); $rules = gateRules();
check(count($map['processes']) === 34 && count(GATE_COBIT_IDS) === 34, '34 procesos COBIT 4.1');
check(gateCobitVerify() === [], 'mapa completo y evidencia real: ' . implode('; ', gateCobitVerify()));
$c = gateCobitSummary(); check(array_sum($c) === 34, 'resumen suma 34');
foreach (['PO' => 10, 'AI' => 7, 'DS' => 13, 'ME' => 4] as $d => $cnt) check(count(array_filter($map['processes'], fn($p) => strpos($p['id'], $d) === 0)) === $cnt, "dominio $d tiene $cnt");
foreach ($map['processes'] as $p) if (in_array($p['status'], ['gap', 'not_applicable'], true)) check(strlen($p['control']) > 20, "{$p['id']}: motivo explicado");
$doc = file_get_contents($root . '/docs/COBIT_GATE.md'); check(strpos($doc, '34 procesos') !== false, 'documento explica los 34 procesos');

// every decision reason carries its COBIT processes
$ip = '8.55.44.33'; gateRecord('honeypot', $ip, '/.env'); putenv('L8_ABUSE_GATE=enforce');
$d = gateEnter($ip, '/', 'web', 'x'); $r = array_values(array_filter($d['reasons'], fn($x) => $x['id'] === 'honeypot'))[0] ?? null;
check($r && $r['cobit'] === ['DS5', 'DS8'], 'la razon de la decision lleva sus procesos COBIT');
gateUnban($ip);

// validation: bad tag rejected
$bad = $rules; $bad['rules'][0]['cobit'] = ['XX9']; check(!gateValidRules($bad), 'etiqueta COBIT invalida rechazada');
check(gateValidRules($rules), 'reglas reales validas');

// mutations: the verifier must notice each kind of damage
$m = $map; $m['processes'][4]['id'] = 'PO1'; check(gateCobitVerify($m) !== [], 'mutacion: proceso duplicado/ausente detectado');
$m = $map; array_pop($m['processes']); check(gateCobitVerify($m) !== [], 'mutacion: falta un proceso');
$m = $map; $m['processes'][1]['evidence'][] = ['type' => 'function', 'ref' => 'noExiste']; check(gateCobitVerify($m) !== [], 'mutacion: funcion inexistente');
$m = $map; $m['processes'][1]['evidence'] = []; check(gateCobitVerify($m) !== [], 'mutacion: implementado sin evidencia');
$m = $map; $m['processes'][1]['status'] = 'bien'; check(gateCobitVerify($m) !== [], 'mutacion: estado invalido');
$rr = $rules; unset($rr['rules'][0]['cobit']); check(gateCobitVerify($map, $rr) !== [], 'mutacion: regla sin etiqueta COBIT');
$rr = $rules; $rr['rules'][0]['cobit'] = ['ME1']; check(gateCobitVerify($map, $rr) !== [], 'mutacion: etiqueta no respaldada por el proceso');

echo "OK abuse-gate-cobit: $n checks\n";
