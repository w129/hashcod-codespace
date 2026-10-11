<?php
// Fixture for tests/e2e/test_backend_runtime.js: schedules slow work with after() and answers at once.
require __DIR__ . '/../../backend-runtime.php';
$marker = getenv('AFTER_MARKER');
hashcodAfter(function () use ($marker) { usleep(1500000); file_put_contents($marker, 'done'); });
hashcodAfter(function () { throw new RuntimeException('a failing callback must not break anything'); });
hashcodJsonResponse(['ok' => true]);
