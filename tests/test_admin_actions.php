<?php
/**
 * Toda acción que el servidor protege con adminRequireAction('…') tiene que poder pedirse a la llave de hardware: si no está en
 * ADMIN_ACTIONS, /api/admin-device/action-challenge responde «Acción no válida.» y, con la doble entrada armada, esa acción no se
 * puede hacer nunca (así falló «Asignar» de las MRN).
 *
 *   php tests/test_admin_actions.php
 */
declare(strict_types=1);
require_once __DIR__ . '/../admin-passkey-lib.php';

$root = dirname(__DIR__);
$used = [];
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
foreach ($it as $f) {
    $path = $f->getPathname();
    if (!str_ends_with($path, '.php') || preg_match('#/(third_party|vendor|node_modules|data_storage|tests)/#', $path)) continue;
    $src = (string)file_get_contents($path);
    if (!str_contains($src, 'adminRequireAction(')) continue;
    // adminRequireAction('accion', …) y adminRequireAction($x ? 'a' : 'b', …)
    preg_match_all("/adminRequireAction\\(\\s*((?:'[a-z0-9-]+'|\\\$\\w+\\s*\\?\\s*'[a-z0-9-]+'\\s*:\\s*'[a-z0-9-]+'|\\\$uri\\s*===\\s*'[^']+'\\s*\\?\\s*'[a-z0-9-]+'\\s*:\\s*'[a-z0-9-]+'))/", $src, $m);
    foreach ($m[1] as $expr) {
        preg_match_all("/'([a-z0-9-]+)'/", preg_replace("/\\\$uri\\s*===\\s*'[^']+'/", '', $expr), $names);
        foreach ($names[1] as $n) $used[$n][] = substr($path, strlen($root) + 1);
    }
}
ksort($used);
$missing = array_diff(array_keys($used), ADMIN_ACTIONS);
foreach ($used as $action => $files) echo (in_array($action, ADMIN_ACTIONS, true) ? '  [PASS] ' : '  [FAIL] ') . $action . '  (' . implode(', ', array_unique($files)) . ")\n";
if (count($used) < 8) { echo "  [FAIL] no se encontraron las acciones protegidas\n"; exit(1); }
echo $missing ? "\n" . count($missing) . " FAILED: no están en ADMIN_ACTIONS: " . implode(', ', $missing) . "\n" : "\nAll passed\n";
exit($missing ? 1 : 0);
