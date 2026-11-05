<?php
// Cron-friendly: delivers due constancia webhooks (retries with backoff). Usage: php scripts/constancia-webhooks-deliver.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../constancia-webhooks.php';
echo json_encode(constanciaWebhookDeliverDue(constanciaDb(), 100)), "\n";
