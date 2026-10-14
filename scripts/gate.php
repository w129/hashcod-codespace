<?php
// CLI de la puerta de entrada: php scripts/gate.php report|explain <ip>|allow <ip> [segundos]|unban <ip>|purge
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../security.php';
require __DIR__ . '/../abuse-gate-cobit.php';
$cmd = $argv[1] ?? 'report'; $ip = $argv[2] ?? '';
$needIp = fn() => ($ip !== '' && filter_var($ip, FILTER_VALIDATE_IP)) ? null : die("Falta una IP valida.\n");
switch ($cmd) {
    case 'report':
        echo 'Modo: ' . gateMode() . "\n";
        foreach (gateRecentDecisions(50) as $r) printf("%s  %-9s %3d  %-8s %s  %s\n", date('c', $r['at']), $r['action'], $r['score'], $r['mode'], $r['ip_hash'], implode(',', array_column($r['reasons'], 'id')));
        break;
    case 'explain':
        $needIp(); $d = gateEvaluate($ip, null);
        echo "Decision: {$d['action']} (score {$d['score']})\n"; foreach ($d['reasons'] as $x) echo sprintf("  %+4d  %s [%s]\n", $x['points'], $x['label'], is_array($x['value']) ? json_encode($x['value']) : $x['value']);
        break;
    case 'allow': $needIp(); gateAllow($ip, (int)($argv[3] ?? 86400), 'cli'); echo "IP permitida.\n"; break;
    case 'unban': $needIp(); gateUnban($ip); echo "IP liberada y su historial reciente olvidado.\n"; break;
    case 'cobit':
        $map = gateCobitLoad(); $icon = ['implemented' => 'OK ', 'partial' => '~  ', 'gap' => 'GAP', 'not_applicable' => 'N/A'];
        foreach ($map['processes'] as $p) printf("%-5s %s  %s\n", $p['id'], $icon[$p['status']], $p['name']);
        $c = gateCobitSummary($map); echo "\nimplementados {$c['implemented']}, parciales {$c['partial']}, brechas {$c['gap']}, no aplicables {$c['not_applicable']} de " . count($map['processes']) . "\n";
        $bad = gateCobitVerify(); foreach ($bad as $b) echo "PROBLEMA: $b\n"; exit($bad ? 1 : 0);
    case 'metrics':
        foreach (gateMetrics(7) as $day => $v) echo $day . '  ' . implode('  ', array_map(fn($k, $x) => "$k=$x", array_keys($v), $v)) . "\n"; break;
    case 'calibrate':
        $c = gateCalibrate((int)($argv[2] ?? 7)); echo json_encode($c, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n"; break;
    case 'promote-check':
        $v = gatePromoteCheck(); echo json_encode($v, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n"; exit($v['ready'] ? 0 : 1);
    case 'visits':
        foreach (gateRecentVisits((int)($argv[2] ?? 30)) as $r) printf("%s  %-9s %3d  %d  %4dms  %s  %-6s %s  %s\n", date('c', $r['at']), $r['action'], $r['score'], $r['status'], $r['duration_ms'], $r['instance'], $r['data']['ua'] ?? '?', $r['data']['path'] ?? '', $r['ip_hash']);
        break;
    case 'visits-summary': echo json_encode(gateVisitSummary((int)($argv[2] ?? 1)), JSON_PRETTY_PRINT) . "\n"; break;
    case 'purge': echo gatePurge() . " registros antiguos eliminados.\n"; break;
    default: echo "Uso: php scripts/gate.php report|explain <ip>|allow <ip> [seg]|unban <ip>|purge|cobit|metrics|calibrate [dias]|promote-check|visits [n]|visits-summary [dias]\n";
}
