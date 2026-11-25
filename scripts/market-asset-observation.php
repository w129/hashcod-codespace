<?php
declare(strict_types=1);
// CLI only. Connect a trusted settlement adapter; no browser or admin price editing.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once dirname(__DIR__).'/shared-kv.php';
require_once dirname(__DIR__).'/hashcod-market-lib.php';
try {
    $key=getenv('HASHCOD_MARKET_SETTLEMENT_HMAC');
    if (!is_string($key)||strlen($key)<32) throw new RuntimeException('Settlement signing key not configured.');
    $raw=stream_get_contents(STDIN,32769);
    $signature=$argv[1] ?? '';
    if (strlen($raw)>32768 || !hash_equals(hash_hmac('sha256',$raw,$key),$signature)) throw new RuntimeException('Invalid settlement signature.');
    $event=json_decode($raw,true,12,JSON_THROW_ON_ERROR);
    if (!is_array($event)) throw new RuntimeException('Invalid event.');
    echo json_encode(['ok'=>true]+hmAssetObservation($event),JSON_THROW_ON_ERROR).PHP_EOL;
} catch(Throwable $e) { fwrite(STDERR,"Observation rejected: ".$e->getMessage().PHP_EOL); exit(1); }
