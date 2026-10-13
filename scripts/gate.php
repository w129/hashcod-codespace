<?php
// CLI de la puerta de entrada: php scripts/gate.php report|explain <ip>|allow <ip> [segundos]|unban <ip>|purge
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../security.php';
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
    case 'purge': echo gatePurge() . " registros antiguos eliminados.\n"; break;
    default: echo "Uso: php scripts/gate.php report|explain <ip>|allow <ip> [seg]|unban <ip>|purge\n";
}
