<?php
declare(strict_types=1);

/**
 * Hashcod Cloud's storage backend: a minimal AWS Signature V4 client for any S3-compatible bucket
 * (AWS S3, Cloudflare R2, Backblaze B2, MinIO, …), no SDK/Composer dependency — same discipline as
 * shared-state.php's hand-rolled Redis client. The platform owner provides their own bucket (never
 * provisioned by this code) via environment variables; without them, Hashcod Cloud tells users
 * storage isn't configured instead of silently writing anywhere that isn't truly durable.
 *
 *   HASHCOD_CLOUD_S3_ENDPOINT   e.g. https://<accountid>.r2.cloudflarestorage.com (Cloudflare R2)
 *                                or https://s3.<region>.amazonaws.com (AWS S3)
 *   HASHCOD_CLOUD_S3_REGION     e.g. auto (R2), us-east-1 (AWS)
 *   HASHCOD_CLOUD_S3_BUCKET
 *   HASHCOD_CLOUD_S3_ACCESS_KEY
 *   HASHCOD_CLOUD_S3_SECRET_KEY
 */

function hcloudConfig(): ?array {
    if (!function_exists('secretGet')) require_once __DIR__ . '/secrets.php';
    $get = static fn(string $name): string => trim((string)secretGet($name, envValue($name)));
    $endpoint = rtrim($get('HASHCOD_CLOUD_S3_ENDPOINT'), '/');
    $region = $get('HASHCOD_CLOUD_S3_REGION') ?: 'auto';
    $bucket = $get('HASHCOD_CLOUD_S3_BUCKET');
    $access = $get('HASHCOD_CLOUD_S3_ACCESS_KEY');
    $secret = $get('HASHCOD_CLOUD_S3_SECRET_KEY');
    if ($endpoint === '' || $bucket === '' || $access === '' || $secret === '') return null;
    $host = parse_url($endpoint, PHP_URL_HOST);
    if (!is_string($host) || $host === '') return null;
    return ['endpoint' => $endpoint, 'host' => $host, 'region' => $region, 'bucket' => $bucket, 'access' => $access, 'secret' => $secret];
}

function hcloudConfigured(): bool { return hcloudConfig() !== null; }

function hcloudSigningKey(string $secret, string $date, string $region): string {
    $kDate = hash_hmac('sha256', $date, 'AWS4' . $secret, true);
    $kRegion = hash_hmac('sha256', $region, $kDate, true);
    $kService = hash_hmac('sha256', 's3', $kRegion, true);
    return hash_hmac('sha256', 'aws4_request', $kService, true);
}

/**
 * Signs and sends one S3 request. $bodyStream, when given, is a readable stream (uploads); otherwise
 * $body is used (empty for GET/HEAD/LIST). Returns ['status'=>int,'headers'=>array,'body'=>string|resource].
 */
function hcloudRequest(array $cfg, string $method, string $key, array $query = [], string $body = '', $bodyStream = null, array $extraHeaders = [], $outStream = null): array {
    $now = gmdate('Ymd\THis\Z');
    $date = substr($now, 0, 8);
    $path = '/' . $cfg['bucket'] . ($key !== '' ? '/' . implode('/', array_map('rawurlencode', explode('/', $key))) : '');
    ksort($query);
    $canonicalQuery = http_build_query($query, '', '&', PHP_QUERY_RFC3986);
    $payloadHash = $bodyStream !== null ? 'UNSIGNED-PAYLOAD' : hash('sha256', $body);

    $headers = ['host' => $cfg['host'], 'x-amz-content-sha256' => $payloadHash, 'x-amz-date' => $now] + $extraHeaders;
    ksort($headers);
    $signedHeaders = implode(';', array_keys($headers));
    $canonicalHeaders = '';
    foreach ($headers as $k => $v) $canonicalHeaders .= $k . ':' . trim((string)$v) . "\n";

    $canonicalRequest = implode("\n", [$method, $path, $canonicalQuery, $canonicalHeaders, $signedHeaders, $payloadHash]);
    $scope = "{$date}/{$cfg['region']}/s3/aws4_request";
    $stringToSign = implode("\n", ['AWS4-HMAC-SHA256', $now, $scope, hash('sha256', $canonicalRequest)]);
    $signature = bin2hex(hash_hmac('sha256', $stringToSign, hcloudSigningKey($cfg['secret'], $date, $cfg['region']), true));

    $authorization = "AWS4-HMAC-SHA256 Credential={$cfg['access']}/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";
    $curlHeaders = ["Authorization: {$authorization}"];
    foreach ($headers as $k => $v) if ($k !== 'host') $curlHeaders[] = "{$k}: {$v}";

    $url = $cfg['endpoint'] . $path . ($canonicalQuery !== '' ? '?' . $canonicalQuery : '');
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $curlHeaders,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 120,
        CURLOPT_HEADER => false,
    ]);
    $responseHeaders = [];
    curl_setopt($ch, CURLOPT_HEADERFUNCTION, function ($c, $line) use (&$responseHeaders) {
        $parts = explode(':', $line, 2);
        if (count($parts) === 2) $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
        return strlen($line);
    });
    if ($bodyStream !== null) {
        curl_setopt($ch, CURLOPT_UPLOAD, true);
        curl_setopt($ch, CURLOPT_INFILE, $bodyStream);
        $size = $extraHeaders['content-length'] ?? null;
        if (is_numeric($size)) curl_setopt($ch, CURLOPT_INFILESIZE, (int)$size);
    } elseif ($body !== '') {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    if ($outStream !== null) {
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, false);
        curl_setopt($ch, CURLOPT_FILE, $outStream);
        curl_exec($ch);
        $responseBody = '';
    } else {
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        $responseBody = curl_exec($ch);
        if ($responseBody === false) $responseBody = '';
    }
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return ['status' => $status, 'headers' => $responseHeaders, 'body' => $responseBody];
}

/** Uploads $filePath's contents to object $key. Returns true on success. */
function hcloudPutFile(array $cfg, string $key, string $filePath, string $contentType): bool {
    $size = @filesize($filePath);
    if ($size === false) return false;
    $fh = @fopen($filePath, 'rb');
    if ($fh === false) return false;
    try {
        $res = hcloudRequest($cfg, 'PUT', $key, [], '', $fh, [
            'content-length' => (string)$size,
            'content-type' => $contentType !== '' ? $contentType : 'application/octet-stream',
        ]);
        return $res['status'] >= 200 && $res['status'] < 300;
    } finally {
        fclose($fh);
    }
}

/** Streams object $key straight to $outStream (e.g. php://output). Returns the HTTP status. */
function hcloudGetToStream(array $cfg, string $key, $outStream): int {
    $res = hcloudRequest($cfg, 'GET', $key, [], '', null, [], $outStream);
    return $res['status'];
}

/** Lists every object under $prefix (handles pagination). Each entry: ['key'=>string,'size'=>int,'lastModified'=>string]. */
function hcloudList(array $cfg, string $prefix): array {
    $out = [];
    $token = null;
    do {
        $query = ['list-type' => '2', 'prefix' => $prefix];
        if ($token !== null) $query['continuation-token'] = $token;
        $res = hcloudRequest($cfg, 'GET', '', $query);
        if ($res['status'] !== 200 || !is_string($res['body'])) break;
        $xml = @simplexml_load_string($res['body']);
        if ($xml === false) break;
        foreach ($xml->Contents ?? [] as $obj) {
            $out[] = ['key' => (string)$obj->Key, 'size' => (int)$obj->Size, 'lastModified' => (string)$obj->LastModified];
        }
        $truncated = (string)($xml->IsTruncated ?? 'false') === 'true';
        $token = $truncated ? (string)($xml->NextContinuationToken ?? '') : null;
        if ($token === '') $token = null;
    } while ($token !== null && count($out) < 5000);
    return $out;
}
