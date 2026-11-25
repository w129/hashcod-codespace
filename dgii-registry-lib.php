<?php
declare(strict_types=1);
/**
 * Listado oficial de contribuyentes de la DGII («Listado de RNC», DGII_RNC.zip) cargado por el administrador
 * (Admin › Negocio › Listado DGII, docs/PRO_CEDULA.md). La DGII no permite descargarlo de forma automatizada, así que el
 * administrador lo descarga en su navegador y lo sube; el servidor lo convierte en una tabla de PostgreSQL y la
 * verificación de cédula del Pro (cedula-verify-lib.php) responde en local, sin enviar la cédula a nadie.
 *
 * Minimización: solo se guardan las cédulas de persona (11 dígitos), su estado y el nombre ya enmascarado («Juan C. P.»);
 * nunca el nombre completo ni los RNC de empresa. La carga se hace en una tabla nueva que sustituye a la anterior de golpe:
 * si el archivo no es válido, el listado anterior sigue en uso.
 */

require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/cedula-verify-lib.php';

const DGII_REG_TABLE = 'hc_dgii_cedula';
const DGII_REG_CHUNK = 4194304;              // 4 MB por trozo de subida
const DGII_REG_MAX_BYTES = 314572800;         // 300 MB: el zip oficial ronda las decenas de MB
const DGII_REG_STATES = '/^(ACTIVO|SUSPENDIDO|DADO DE BAJA|CESE TEMPORAL|ANULADO|RECHAZADO|INACTIVO|BAJA[\p{L} ]*|[\p{L} ]*SUSPEN[\p{L} ]*)$/u';

function dgiiRegEnabled(): bool { return sharedKvEnabled(); }

function dgiiRegUploadDir(): string {
    $dir = sys_get_temp_dir() . '/hashcod-dgii-upload';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

function dgiiRegUploadPath(string $id): ?string {
    return preg_match('/^[a-f0-9]{32}$/D', $id) ? dgiiRegUploadDir() . '/' . $id . '.part' : null;
}

/** Estado del listado cargado (o null si no hay ninguno). */
function dgiiRegStatus(): ?array {
    if (!dgiiRegEnabled()) return null;
    $meta = sharedKvGet('dgii-registry', 'meta');
    $meta = is_string($meta) ? json_decode($meta, true) : null;
    return is_array($meta) ? $meta : null;
}

/** found / not_found si hay listado cargado; null si no lo hay (la verificación usa entonces el respaldo). */
function dgiiRegLookup(string $digits): ?array {
    if (!preg_match('/^\d{11}$/D', $digits) || dgiiRegStatus() === null) return null;
    try {
        $row = sharedKvRun(static function (PDO $pdo) use ($digits) {
            $st = $pdo->prepare('SELECT name, state FROM ' . DGII_REG_TABLE . ' WHERE cedula = ?');
            $st->execute([$digits]);
            return $st->fetch() ?: null;
        });
    } catch (Throwable) {
        return null;
    }
    return $row ? ['status' => 'found', 'name' => (string)$row['name'], 'state' => (string)$row['state'], 'source' => 'listado']
                : ['status' => 'not_found', 'source' => 'listado'];
}

/** Una línea del TXT de la DGII → [cédula, nombre enmascarado, estado] o null (RNC de empresa, cabecera, línea rota). */
function dgiiRegParseLine(string $line): ?array {
    if (!str_contains($line, '|')) return null;
    if (!mb_check_encoding($line, 'UTF-8')) $line = mb_convert_encoding($line, 'UTF-8', 'Windows-1252');
    $fields = array_map('trim', explode('|', rtrim($line, "\r\n")));
    $id = preg_replace('/\D+/', '', $fields[0] ?? '');
    if (strlen($id) !== 11) return null;   // solo cédulas de persona; las inscritas son reales aunque no cumplan el dígito
    $name = preg_replace('/\s+/u', ' ', $fields[1] ?? '');
    if ($name === '' || mb_strlen($name) > 300) return null;
    $state = '';
    for ($i = count($fields) - 1; $i >= 2; $i--) {
        $candidate = mb_strtoupper(preg_replace('/\s+/u', ' ', $fields[$i]), 'UTF-8');
        if ($candidate !== '' && preg_match(DGII_REG_STATES, $candidate)) { $state = $candidate; break; }
    }
    return [$id, cedulaMaskName($name), mb_substr($state, 0, 30)];
}

/** Abre el TXT: dentro del zip oficial (la entrada .txt más grande) o subido directamente. Devuelve [flujo, zip]: el
 *  ZipArchive debe seguir vivo mientras se lee el flujo. */
function dgiiRegOpen(string $path): array {
    $head = (string)file_get_contents($path, false, null, 0, 4);
    if (str_starts_with($head, "PK\x03\x04")) {
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) throw new RuntimeException('El archivo .zip está dañado.');
        $best = null; $size = -1;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $st = $zip->statIndex($i);
            if ($st && preg_match('/\.(txt|csv)$/i', $st['name']) && $st['size'] > $size) { $best = $st['name']; $size = $st['size']; }
        }
        if ($best === null) throw new RuntimeException('El .zip no contiene el listado (.txt) de la DGII.');
        $stream = $zip->getStream($best);
        if (!$stream) throw new RuntimeException('No se pudo leer el listado dentro del .zip.');
        return [$stream, $zip];
    }
    $stream = fopen($path, 'rb');
    if (!$stream) throw new RuntimeException('No se pudo leer el archivo.');
    return [$stream, null];
}

/** Carga el listado subido en una tabla nueva y la pone en uso. Devuelve el resumen guardado como estado. */
function dgiiRegImport(string $path, string $fileName): array {
    if (!dgiiRegEnabled()) throw new RuntimeException('El almacenamiento compartido no está configurado.');
    [$stream, $zip] = dgiiRegOpen($path);
    $started = microtime(true);
    $result = sharedKvRun(static function (PDO $pdo) use ($stream) {
        $next = DGII_REG_TABLE . '_next';
        $pdo->exec("SET statement_timeout = '600s'");   // solo durante la carga (el almacén usa 30 s)
        $pdo->exec("DROP TABLE IF EXISTS $next");
        $pdo->exec("CREATE TABLE $next (cedula char(11) PRIMARY KEY, name text NOT NULL, state text NOT NULL)");
        $lines = 0; $kept = 0; $batch = []; $seen = [];
        $flush = static function () use ($pdo, $next, &$batch, &$kept): void {
            if (!$batch) return;
            if (!$pdo->pgsqlCopyFromArray($next, $batch, "\t", '\\\\N', 'cedula,name,state')) throw new RuntimeException('No se pudo copiar el listado.');
            $kept += count($batch);
            $batch = [];
        };
        while (($line = fgets($stream, 8192)) !== false) {
            $lines++;
            $row = dgiiRegParseLine($line);
            if ($row === null || isset($seen[$row[0]])) continue;
            $seen[$row[0]] = true;
            $batch[] = implode("\t", array_map(static fn(string $v): string => str_replace(["\\", "\t", "\n", "\r"], ['\\\\', ' ', ' ', ' '], $v), $row));
            if (count($batch) >= 20000) $flush();
        }
        $flush();
        if ($kept < 1000) {
            $pdo->exec("DROP TABLE IF EXISTS $next");
            $pdo->exec("SET statement_timeout = '30s'");
            throw new RuntimeException($lines > 0
                ? "El archivo no tiene el formato del listado de la DGII ($lines líneas leídas, $kept cédulas reconocidas). Se mantiene el listado anterior."
                : 'El archivo está vacío.');
        }
        $pdo->beginTransaction();
        $pdo->exec('DROP TABLE IF EXISTS ' . DGII_REG_TABLE);
        $pdo->exec("ALTER TABLE $next RENAME TO " . DGII_REG_TABLE);
        $pdo->exec('ALTER INDEX IF EXISTS ' . $next . '_pkey RENAME TO ' . DGII_REG_TABLE . '_pkey');
        $pdo->commit();
        $pdo->exec("SET statement_timeout = '30s'");
        return ['lines' => $lines, 'cedulas' => $kept];
    });
    fclose($stream);
    $zip?->close();
    $meta = $result + ['loadedAt' => time(), 'file' => mb_substr(basename($fileName), 0, 120), 'seconds' => round(microtime(true) - $started, 1)];
    sharedKvPut('dgii-registry', 'meta', json_encode($meta, JSON_UNESCAPED_UNICODE));
    return $meta;
}

/** API del Admin: status | begin | chunk | finish (subida por trozos de 4 MB, como el buzón). */
function dgiiRegApi(array $in): array {
    $action = (string)($in['action'] ?? '');
    if ($action === 'status') return ['ok' => true, 'enabled' => dgiiRegEnabled(), 'registry' => dgiiRegStatus()];
    if (!dgiiRegEnabled()) return ['ok' => false, 'error' => 'El almacenamiento compartido no está configurado.', 'status' => 503];
    if ($action === 'begin') {
        $size = (int)($in['size'] ?? 0);
        if ($size < 1 || $size > DGII_REG_MAX_BYTES) return ['ok' => false, 'error' => 'El archivo debe ocupar entre 1 byte y 300 MB.', 'status' => 413];
        foreach (glob(dgiiRegUploadDir() . '/*.part') ?: [] as $old) if (filemtime($old) < time() - 3600) @unlink($old);
        $id = bin2hex(random_bytes(16));
        touch(dgiiRegUploadPath($id));
        return ['ok' => true, 'upload' => $id, 'chunk' => DGII_REG_CHUNK];
    }
    $path = dgiiRegUploadPath((string)($in['upload'] ?? ''));
    if ($path === null || !is_file($path)) return ['ok' => false, 'error' => 'La subida caducó. Vuelve a elegir el archivo.', 'status' => 404];
    if ($action === 'chunk') {
        $bytes = base64_decode((string)($in['data'] ?? ''), true);
        $n = (int)($in['n'] ?? -1);
        if ($bytes === false || strlen($bytes) > DGII_REG_CHUNK || $n < 0 || filesize($path) !== $n * DGII_REG_CHUNK) return ['ok' => false, 'error' => 'Trozo no válido.', 'status' => 400];
        if (filesize($path) + strlen($bytes) > DGII_REG_MAX_BYTES) { @unlink($path); return ['ok' => false, 'error' => 'El archivo supera 300 MB.', 'status' => 413]; }
        file_put_contents($path, $bytes, FILE_APPEND | LOCK_EX);
        return ['ok' => true, 'received' => filesize($path)];
    }
    if ($action === 'finish') {
        @set_time_limit(900);
        try {
            return ['ok' => true, 'registry' => dgiiRegImport($path, (string)($in['name'] ?? 'DGII_RNC.zip'))];
        } catch (RuntimeException $e) {
            return ['ok' => false, 'error' => $e->getMessage(), 'status' => 422];
        } finally {
            @unlink($path);
        }
    }
    return ['ok' => false, 'error' => 'Acción no válida.', 'status' => 400];
}
