<?php
require dirname(__DIR__, 2) . '/security.php';
foreach (['https://example.supabase.co'=>'https://example.supabase.co', 'https://example.supabase.co/rest/v1'=>'https://example.supabase.co', 'http://example.com'=>'', 'https://user:pass@example.com'=>'', 'https://127.0.0.1'=>'', 'https://localhost'=>'', 'https://service.internal'=>'', "https://example.com/#https:"] as $url=>$expected) {
    if (is_int($url)) { $url=$expected; $expected=''; }
    if (securityCspOrigin($url) !== $expected) throw new RuntimeException('Invalid CSP origin filtering');
}
echo "PASS: exact CSP origins, credentials and internal hosts rejected\n";

putenv('SUPABASE_URL=https://synthetic-project.supabase.co');
$sources = securityCspConnectSources();
if (!str_contains($sources, 'https://synthetic-project.storage.supabase.co') || !str_contains($sources, 'wss://synthetic-project.supabase.co') || preg_match('/(?:^|\s)(?:https:|wss:)(?:\s|$)/', $sources)) throw new RuntimeException('Direct storage/realtime must use exact project origins');
echo "PASS: configured direct storage and realtime use exact project origins\n";

putenv('SUPABASE_URL=');
$sources = securityCspConnectSources();
if (!str_contains($sources, 'https://azzzmfwoqcbvsfjvmqyz.supabase.co') || !str_contains($sources, 'https://azzzmfwoqcbvsfjvmqyz.storage.supabase.co')) throw new RuntimeException('Files uploads must reach the edge project even without SUPABASE_URL');
putenv('HASHCOD_SHARED_CLOUD_URL=https://other-ref.supabase.co/functions/v1/hashcod-shared-cloud');
if (!str_contains(securityCspConnectSources(), 'https://other-ref.storage.supabase.co')) throw new RuntimeException('A configured shared-cloud URL decides the storage origin');
putenv('HASHCOD_SHARED_CLOUD_URL');
echo "PASS: Files direct uploads are allowed by the CSP even when SUPABASE_URL is not set\n";
