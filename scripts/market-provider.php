<?php
declare(strict_types=1);
/**
 * Conector de proveedores del Mercado (docs/HASHCOD_MARKET.md). Proceso de larga duración que arranca docker-entrypoint.sh.
 *
 *  · Escucha en tiempo real las operaciones públicas de Coinbase Exchange (WebSocket, canal «matches», sin clave) para
 *    los índices Python con cotizaciones reales que tienen feed = {source: coinbase, product: BTC-USD…}, y entrega cada
 *    operación a su algoritmo como tick (timestamp en ms, price, volume, id). Las velas se forman solo con esas operaciones.
 *  · Cada 15 s consulta todos los índices Python: así su algoritmo sigue arrancado (también tras un despliegue, continuando
 *    desde el último cierre) y sus velas de 1 s quedan guardadas aunque nadie tenga el gráfico abierto.
 *  · Si ningún índice está conectado a un proveedor, crea BTCUSD (Coinbase, BTC-USD) con la plantilla de cotizaciones
 *    reales, publicado, para que el Mercado tenga datos reales desde el primer arranque. HASHCOD_MARKET_SEED=0 lo desactiva.
 * No guarda credenciales ni envía datos de la plataforma: solo se suscribe a datos públicos.
 */

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$_SERVER['HTTP_HOST'] = $_SERVER['HTTP_HOST'] ?? '127.0.0.1';
require_once __DIR__ . '/../shared-kv.php';
require_once __DIR__ . '/../platform-auth-lib.php';
require_once __DIR__ . '/../desktop-runtime.php';
require_once __DIR__ . '/../hashcod-market-lib.php';

const MP_COINBASE_HOST = 'ws-feed.exchange.coinbase.com';
const MP_CATALOG_EVERY = 10;
const MP_PERSIST_EVERY = 15;
const MP_SEED_SYMBOL = 'BTCUSD';

function mpLog(string $message): void { fwrite(STDERR, '[market-provider] ' . gmdate('H:i:s') . ' ' . $message . "\n"); }

/** Cliente WebSocket mínimo (RFC 6455) sobre TLS, con túnel CONNECT si hay HTTPS_PROXY. Solo texto, sin extensiones. */
final class MarketWebSocket {
    private string $buffer = '';
    private string $fragments = '';
    private function __construct(private $stream) {}

    public static function open(string $host, string $path = '/'): self {
        $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $host, 'SNI_enabled' => true]]);
        $proxy = getenv('HTTPS_PROXY') ?: getenv('https_proxy') ?: '';
        if ($proxy !== '') {
            $u = parse_url($proxy);
            $stream = @stream_socket_client('tcp://' . ($u['host'] ?? '') . ':' . ($u['port'] ?? 80), $errno, $error, 10, STREAM_CLIENT_CONNECT, $ctx);
            if (!$stream) throw new RuntimeException("proxy: $error");
            $auth = isset($u['user']) ? 'Proxy-Authorization: Basic ' . base64_encode(rawurldecode($u['user']) . ':' . rawurldecode($u['pass'] ?? '')) . "\r\n" : '';
            fwrite($stream, "CONNECT $host:443 HTTP/1.1\r\nHost: $host:443\r\n{$auth}\r\n");
            $head = self::readHead($stream);
            if (!preg_match('~^HTTP/\S+ 200~', $head)) throw new RuntimeException('proxy: ' . strtok($head, "\r\n"));
            if (!stream_socket_enable_crypto($stream, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new RuntimeException('tls');
        } else {
            $stream = @stream_socket_client("ssl://$host:443", $errno, $error, 10, STREAM_CLIENT_CONNECT, $ctx);
            if (!$stream) throw new RuntimeException("connect: $error");
        }
        $key = base64_encode(random_bytes(16));
        fwrite($stream, "GET $path HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\nUser-Agent: hashcod-market/1\r\n\r\n");
        $head = self::readHead($stream);
        $accept = base64_encode(sha1($key . '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', true));
        if (!preg_match('~^HTTP/\S+ 101~', $head) || stripos($head, "sec-websocket-accept: $accept") === false) {
            throw new RuntimeException('handshake: ' . strtok($head, "\r\n"));
        }
        stream_set_blocking($stream, false);
        return new self($stream);
    }

    private static function readHead($stream): string {
        stream_set_timeout($stream, 10);
        $head = '';
        while (!str_contains($head, "\r\n\r\n")) {
            $line = fgets($stream, 8192);
            if ($line === false || strlen($head) > 16384) throw new RuntimeException('respuesta incompleta');
            $head .= $line;
        }
        return $head;
    }

    public function sendText(string $payload): void { $this->sendFrame(0x1, $payload); }

    private function sendFrame(int $opcode, string $payload): void {
        $length = strlen($payload);
        $header = chr(0x80 | $opcode) . ($length < 126 ? chr(0x80 | $length) : ($length < 65536 ? chr(0x80 | 126) . pack('n', $length) : chr(0x80 | 127) . pack('J', $length)));
        $mask = random_bytes(4);
        $masked = $payload ^ str_repeat($mask, intdiv($length, 4) + 1);
        $frame = $header . $mask . substr($masked, 0, $length);
        stream_set_blocking($this->stream, true);
        for ($sent = 0; $sent < strlen($frame);) {
            $n = fwrite($this->stream, substr($frame, $sent));
            if ($n === false || $n === 0) throw new RuntimeException('envío');
            $sent += $n;
        }
        stream_set_blocking($this->stream, false);
    }

    /** Mensajes de texto recibidos en, como mucho, $timeout segundos. */
    public function read(float $timeout): array {
        $read = [$this->stream]; $w = $e = null;
        if (stream_select($read, $w, $e, (int)$timeout, (int)(fmod($timeout, 1) * 1e6)) === false) throw new RuntimeException('select');
        while (($chunk = fread($this->stream, 65536)) !== false && $chunk !== '') $this->buffer .= $chunk;
        if (feof($this->stream)) throw new RuntimeException('conexión cerrada');
        $messages = [];
        while (strlen($this->buffer) >= 2) {
            $b0 = ord($this->buffer[0]); $b1 = ord($this->buffer[1]);
            $length = $b1 & 0x7f; $offset = 2;
            if ($length === 126) { if (strlen($this->buffer) < 4) break; $length = unpack('n', substr($this->buffer, 2, 2))[1]; $offset = 4; }
            elseif ($length === 127) { if (strlen($this->buffer) < 10) break; $length = unpack('J', substr($this->buffer, 2, 8))[1]; $offset = 10; }
            if ($length > 16 << 20) throw new RuntimeException('trama demasiado grande');
            $mask = '';
            if ($b1 & 0x80) { $mask = substr($this->buffer, $offset, 4); $offset += 4; }
            if (strlen($this->buffer) < $offset + $length) break;
            $payload = substr($this->buffer, $offset, $length);
            if ($mask !== '') $payload ^= str_repeat($mask, intdiv($length, 4) + 1);
            $payload = substr($payload, 0, $length);
            $this->buffer = substr($this->buffer, $offset + $length);
            $opcode = $b0 & 0x0f;
            if ($opcode === 0x8) throw new RuntimeException('el proveedor cerró la conexión');
            if ($opcode === 0x9) { $this->sendFrame(0xA, $payload); continue; }
            if ($opcode === 0xA) continue;
            $this->fragments .= $payload;
            if ($b0 & 0x80) { $messages[] = $this->fragments; $this->fragments = ''; }
        }
        return $messages;
    }

    public function close(): void { @fclose($this->stream); }
}

/** ISO 8601 de Coinbase ("2026-11-25T15:13:29.853366Z") → milisegundos. */
function mpMillis(string $iso): ?int {
    if (!preg_match('~^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z$~', $iso, $m)) return null;
    $seconds = strtotime($m[1] . 'Z');
    return $seconds === false ? null : $seconds * 1000 + (int)substr(str_pad($m[2] ?? '0', 3, '0'), 0, 3);
}

/** Crea BTCUSD conectado a Coinbase si el catálogo no tiene ningún índice con proveedor conectado. */
function mpSeed(array $catalog): void {
    if (getenv('HASHCOD_MARKET_SEED') === '0') return;
    foreach ($catalog as $instrument) if (isset($instrument['feed'])) return;
    if (isset($catalog[MP_SEED_SYMBOL])) return;
    $recipe = file_get_contents(__DIR__ . '/market-runner/templates/indice-cotizaciones.py');
    $instrument = hashcodMarketNormalizeInstrument(['symbol' => MP_SEED_SYMBOL, 'name' => 'Bitcoin / dólar estadounidense', 'kind' => 'index',
        'source' => 'import', 'provider' => 'Coinbase Exchange', 'active' => true, 'recipeMode' => 'runner', 'runnerMode' => 'live',
        'feed' => ['source' => 'coinbase', 'product' => 'BTC-USD']]);
    hashcodMarketSave($instrument, $recipe);
    mpLog('creado ' . MP_SEED_SYMBOL . ' con cotizaciones reales de Coinbase Exchange (BTC-USD)');
}

function mpMain(): never {
    $ws = null; $subscribed = []; $feeds = []; $runners = [];
    $nextCatalog = 0; $nextPersist = 0; $retryAt = 0; $backoff = 2; $stats = ['ticks' => 0, 'late' => 0]; $nextStats = time() + 60;
    while (true) {
        $now = time();
        if ($now >= $nextCatalog) {
            $nextCatalog = $now + MP_CATALOG_EVERY;
            try {
                $catalog = hashcodMarketCatalog(true);
                mpSeed($catalog);
                $catalog = hashcodMarketCatalog(true);
                $feeds = []; $runners = [];
                foreach ($catalog as $instrument) {
                    if (($instrument['recipeMode'] ?? '') !== 'runner' || !isset($instrument['recipe'])) continue;
                    $runners[] = $instrument;
                    $feed = $instrument['feed'] ?? null;
                    if (($instrument['runnerMode'] ?? 'live') === 'live' && ($feed['source'] ?? '') === 'coinbase') $feeds[$feed['product']][] = $instrument;
                }
                $products = array_keys($feeds); sort($products);
                if ($ws && $products !== $subscribed) { $ws->close(); $ws = null; }
            } catch (Throwable $e) { mpLog('catálogo no disponible: ' . $e->getMessage()); }
        }
        if ($now >= $nextPersist) {
            $nextPersist = $now + MP_PERSIST_EVERY;
            foreach ($runners as $instrument) {
                try { hashcodMarketHistory($instrument, '1s'); } catch (Throwable $e) { mpLog($instrument['symbol'] . ': ' . $e->getMessage()); }
            }
        }
        if ($feeds && !$ws && $now >= $retryAt) {
            $products = array_keys($feeds); sort($products);
            try {
                $ws = MarketWebSocket::open(MP_COINBASE_HOST);
                $ws->sendText(json_encode(['type' => 'subscribe', 'product_ids' => $products, 'channels' => ['matches']]));
                $subscribed = $products; $backoff = 2;
                mpLog('conectado a Coinbase Exchange: ' . implode(', ', $products));
            } catch (Throwable $e) {
                $ws = null; $retryAt = $now + $backoff; $backoff = min(60, $backoff * 2);
                mpLog('sin conexión con Coinbase Exchange (' . $e->getMessage() . '); reintento en ' . ($retryAt - $now) . ' s');
            }
        }
        if (!$ws) { usleep(500000); continue; }
        try {
            foreach ($ws->read(0.5) as $raw) {
                $event = json_decode($raw, true);
                if (!is_array($event)) continue;
                if (($event['type'] ?? '') === 'error') throw new RuntimeException('Coinbase: ' . ($event['message'] ?? 'error'));
                if (($event['type'] ?? '') !== 'match') continue;
                $ms = mpMillis((string)($event['time'] ?? ''));
                $price = (float)($event['price'] ?? 0); $size = (float)($event['size'] ?? 0);
                if ($ms === null || $price <= 0) continue;
                $tick = ['timestamp' => min($ms, (int)floor(microtime(true) * 1000)), 'price' => $price, 'volume' => $size,
                    'id' => 'cb:' . ($event['product_id'] ?? '') . ':' . ($event['trade_id'] ?? '')];
                foreach ($feeds[$event['product_id'] ?? ''] ?? [] as $instrument) {
                    try {
                        $result = hashcodMarketRunnerCall('tick', ['symbol' => $instrument['symbol'], 'key' => hashcodMarketRunnerKey($instrument, $instrument['recipe']), 'tick' => $tick]);
                        if (($result['state'] ?? '') === 'not_started') hashcodMarketRunnerStatus($instrument);
                        else $stats['ticks']++;
                    } catch (HashcodMarketInputError) { $stats['late']++; }   // fuera del segundo en curso o algoritmo arrancando
                }
            }
        } catch (Throwable $e) {
            mpLog('conexión con Coinbase Exchange perdida: ' . $e->getMessage());
            $ws->close(); $ws = null; $retryAt = time() + $backoff; $backoff = min(60, $backoff * 2);
        }
        if (time() >= $nextStats) { mpLog("operaciones entregadas: {$stats['ticks']} · descartadas por llegar tarde: {$stats['late']}"); $stats = ['ticks' => 0, 'late' => 0]; $nextStats = time() + 60; }
    }
}

if (!sharedKvEnabled()) { mpLog('el almacenamiento compartido no está configurado: el conector no arranca'); sleep(60); exit(1); }
mpMain();
