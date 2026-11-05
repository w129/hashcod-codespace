<?php
declare(strict_types=1);
// Isolate the actual pure functions; their production includes initialize unrelated account/provider services.
$root = dirname(__DIR__);
foreach (['security.php' => ['securityIsDeniedPath', 'securityIsAllowedStatic'], 'ai-access-lib.php' => ['aiAccessGuide']] as $file => $functions) {
    $source = (string)file_get_contents($root . '/' . $file);
    foreach ($functions as $name) {
        if (!preg_match('/^function ' . preg_quote($name, '/') . '\b.*?^\}/ms', $source, $match)) throw new RuntimeException('Missing function ' . $name);
        eval($match[0]); // Trusted repository code only, never request input.
    }
}
require_once $root . '/entry-assets.php';
function check(bool $ok, string $message): void { if (!$ok) throw new RuntimeException($message); }
foreach (['/mcp', '/mcp/', '/mcp/hashcod-agent/server.mjs', '/MCP/hashcod-agent/dist/stdio.js', '/mcp/hashcod-agent/node_modules/example.js'] as $path) {
    check(securityIsDeniedPath($path), 'Companion source must remain private: ' . $path);
}
check(!securityIsAllowedStatic('/mcp/hashcod-agent/dist/stdio.js'), 'PHP static fallback must not serve server source');
check(!securityIsAllowedStatic('/mcp/hashcod-agent/server.mjs'), 'PHP static fallback must not serve the stdio launcher');
check(securityIsAllowedStatic('/components/hashcod-webmcp.js'), 'Public browser bridge must load without account material');
check(entryAssetIsMutable('/components/hashcod-webmcp.js'), 'Bridge must participate in content-based cache invalidation');
foreach (['js', 'css'] as $extension) {
    check(securityIsAllowedStatic('/components/hashcod-agent-cursor.' . $extension), 'Cursor public asset missing');
    check(entryAssetIsMutable('/components/hashcod-agent-cursor.' . $extension), 'Cursor asset hash missing');
}
$guide = aiAccessGuide('https://hashcodcodespace.dev');
check(count($guide['steps']) === 4, 'Existing approval steps must remain available');
check(in_array('hashcod_attach_file', $guide['webmcp']['tools'], true), 'Attachment contract missing');
check(count($guide['webmcp']['tools']) === 11, 'Expected eleven in-page tool contracts');
foreach (['inspect', 'prepare', 'execute', 'cancel'] as $action) check(in_array('hashcod_command_' . $action, $guide['webmcp']['tools'], true), 'Missing Command tool: ' . $action);
check(isset($guide['webmcp']['commandWorkspace']['guards']), 'Command guard guidance missing');
$config = $guide['webmcp']['visualMcp']['config']['mcpServers']['hashcod'];
check($config['command'] === 'node', 'MCP client must use a local stdio command');
check($config['env']['HASHCOD_PLATFORM_ORIGIN'] === 'https://hashcodcodespace.dev', 'MCP client must stay bound to the platform origin');
check(str_contains(implode(' ', $guide['webmcp']['visualMcp']['setup']), 'npm run build'), 'Setup must build the TypeScript companion');
$caddy = (string)file_get_contents($root . '/Caddyfile');
check(strpos($caddy, 'handle @privateMcp') < strpos($caddy, 'handle @static'), 'MCP source denial must precede generic static handling');
check(str_contains($caddy, '@entryRuntime path /components/hashcod-webmcp.js'), 'Hosted bridge cache handler missing');
$entry = (string)file_get_contents($root . '/mldsa-access.php');
check(str_contains($entry, 'data-hashcod-webmcp="true"'), 'Shared entry must load WebMCP in both editions');
check(str_contains($entry, 'data-hashcod-agent-cursor="true"'), 'Shared entry cursor missing');
check(strpos($entry, 'data-hashcod-agent-cursor="true"') < strpos($entry, 'data-hashcod-webmcp="true"'), 'Cursor must load before bridge');
foreach (['js', 'css'] as $extension) check(str_contains($caddy, '/components/hashcod-agent-cursor.' . $extension), 'Cursor cache boundary missing');
echo "PASS: approval guide, MCP setup, private server source, browser bridge and cache boundaries.\n";


