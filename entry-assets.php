<?php
// Shared by the hosted and local PHP entry. These filenames are mutable;
// their historical ?v labels are not content hashes.
function entryAssetIsMutable(string $path): bool {
    return in_array($path, [
        '/components/mldsa-access-gate.js',
        '/components/mldsa-access-gate.css',
        '/components/mldsa-access-gate-loader.js',
        '/components/universal-cloud-persistence.js',
        '/components/workspace-media-bootstrap.js',
        '/components/file-vault-commit-recovery.js',
        '/components/file-vault-totp.bundle.js',
        '/components/file-vault-totp.css',
        '/components/file-vault-fast-upload-v5.js',
        '/components/product-image-cloud-sync.js',
        '/components/workspace-image-vault-sync.js',
        '/components/code-access.bundle.js',
        '/components/code-access.bundle.css',
        '/components/monaco-editor.worker.js',
        '/components/center-empty-state.bundle.js',
        '/components/center-empty-state.bundle.css',
        '/components/hashcod-webmcp.js',
        '/components/hashcod-agent-cursor.js',
        '/components/hashcod-agent-cursor.css',
        '/components/first-screen-branched-menu.bundle.js',
        '/components/first-screen-branched-menu.bundle.css',
        '/components/entry-brand-hero.css',
        '/components/page-mascot-walker.js',
        '/components/page-mascot-walker.css',
        '/components/platform-intro.js',
        '/components/platform-intro.css',
        '/components/ai-orbit.js',
        '/components/ai-orbit.css',
        '/components/vpn-gate.js',
    ], true);
}

function entryAssetUrl(string $base, string $asset): string {
    $path = '/' . explode('?', $asset, 2)[0];
    $url = $base . $asset;
    if (entryAssetIsMutable($path)) {
        $file = __DIR__ . $path;
        $digest = is_file($file) ? hash_file('sha256', $file) : false;
        if (is_string($digest)) {
            $url .= (str_contains($asset, '?') ? '&' : '?') . 'hash=' . $digest;
        }
    }
    return htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
}


