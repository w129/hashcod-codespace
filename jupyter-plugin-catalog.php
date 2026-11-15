<?php
declare(strict_types=1);
require_once __DIR__ . '/shared-kv.php';

const JUPYTER_PLUGIN_NS = 'jupyter_plugins_v1';

function jupyterPluginsReply(int $status, array $data): void {
    http_response_code($status);
    echo json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function jupyterPluginText(array $input, string $key, int $bytes, bool $required = false): string {
    $value = $input[$key] ?? '';
    if (!is_string($value) || strlen($value) > $bytes || ($required && trim($value) === '')) {
        throw new InvalidArgumentException();
    }
    return $value;
}

function jupyterPluginEntry(array $input): array {
    $path = jupyterPluginText($input, 'sourcePath', 512, true);
    if (!preg_match('/\.(?:md|markdown)$/iD', $path)) throw new InvalidArgumentException();
    $icon = jupyterPluginText($input, 'icon', 699100);
    if ($icon !== '') {
        if (!preg_match('~^data:image/(png|webp);base64,([A-Za-z0-9+/=]+)$~D', $icon, $match)) throw new InvalidArgumentException();
        $bytes = base64_decode($match[2], true);
        $image = is_string($bytes) && strlen($bytes) <= 524288 ? @getimagesizefromstring($bytes) : false;
        if (!$image || $image['mime'] !== 'image/' . $match[1] || $image[0] > 2048 || $image[1] > 2048) throw new InvalidArgumentException();
    }
    $raw = $input['repoCard'] ?? [];
    if (!is_array($raw)) throw new InvalidArgumentException();
    $card = array_intersect_key($raw, array_flip(['variant', 'language', 'languageColor', 'stars', 'forks', 'license', 'topics', 'updatedAt', 'isArchived', 'isFork']));
    foreach (['variant', 'language', 'languageColor', 'license', 'updatedAt'] as $key) jupyterPluginText($card, $key, 256);
    foreach (['stars', 'forks'] as $key) if (isset($card[$key]) && (!is_int($card[$key]) || $card[$key] < 0)) throw new InvalidArgumentException();
    foreach (['isArchived', 'isFork'] as $key) if (isset($card[$key]) && !is_bool($card[$key])) throw new InvalidArgumentException();
    if (isset($card['topics'])) {
        if (!is_array($card['topics']) || !array_is_list($card['topics']) || count($card['topics']) > 50) throw new InvalidArgumentException();
        foreach ($card['topics'] as $topic) if (!is_string($topic) || strlen($topic) > 128) throw new InvalidArgumentException();
    }
    return ['sourcePath' => $path, 'title' => jupyterPluginText($input, 'title', 480, true),
        'description' => jupyterPluginText($input, 'description', 4000),
        'markdown' => jupyterPluginText($input, 'markdown', 512 * 1024), 'icon' => $icon, 'repoCard' => $card];
}

function jupyterPluginList(string $owner): array {
    $stored = sharedKvGet(JUPYTER_PLUGIN_NS, 'catalog');
    $entries = $stored === null ? [] : json_decode($stored, true, 512, JSON_THROW_ON_ERROR);
    return array_values(array_map(static function (array $entry) use ($owner): array {
        $entry['editable'] = hash_equals($entry['owner'], $owner);
        $entry['shared'] = true;
        unset($entry['owner']);
        if (!$entry['editable']) unset($entry['sourcePath']);
        return $entry;
    }, $entries));
}

function jupyterPluginWrite(string $owner, string $action, string $id, ?array $entry): void {
    sharedKvUpdate(JUPYTER_PLUGIN_NS, 'catalog', static function (?string $stored) use ($owner, $action, $id, $entry): array {
        $entries = $stored === null ? [] : json_decode($stored, true, 512, JSON_THROW_ON_ERROR);
        if ($id !== '' && (!isset($entries[$id]) || !hash_equals($entries[$id]['owner'], $owner))) {
            throw new DomainException();
        }
        if ($action === 'remove') {
            unset($entries[$id]);
        } else {
            // The same source file can be republished by its owner without duplicating the card.
            if ($id === '') {
                foreach ($entries as $key => $existing) {
                    if ($existing['owner'] === $owner && $existing['sourcePath'] === $entry['sourcePath']) {
                        $id = $key;
                        break;
                    }
                }
            }
            $id = $id !== '' ? $id : bin2hex(random_bytes(16));
            $entries[$id] = $entry + ['path' => $id, 'owner' => $owner];
        }
        $payload = json_encode($entries, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (strlen($payload) > 20 * 1024 * 1024) throw new OverflowException();
        return ['write', $payload];
    }, true);
}

function jupyterPluginCatalogServe(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, ['GET', 'POST'], true)) {
        header('Allow: GET, POST');
        jupyterPluginsReply(405, ['error' => 'Método no permitido.']);
        return;
    }
    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil'])) {
        jupyterPluginsReply(401, ['error' => 'Inicia sesión con tu cuenta.']);
        return;
    }
    $owner = $session['uid'];
    if (!hash_equals(hash('sha256', 'jupyter-account:' . $owner), (string)($_SERVER['HTTP_X_HASHCOD_JUPYTER_WORKSPACE'] ?? ''))) {
        jupyterPluginsReply(409, ['error' => 'La cuenta cambió. Recarga Jupyter MFA.']);
        return;
    }
    try {
        if ($method === 'GET') {
            jupyterPluginsReply(200, ['plugins' => jupyterPluginList($owner)]);
            return;
        }
        if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'
            || strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
            jupyterPluginsReply(403, ['error' => 'Origen no permitido.']);
            return;
        }
        if (empty(securityRateAllowSliding('jupyter_plugin_write_' . $owner, 24, 60)['allowed'])) {
            jupyterPluginsReply(429, ['error' => 'Espera un minuto antes de volver a publicar.']);
            return;
        }
        $raw = file_get_contents('php://input', false, null, 0, 2000001);
        if (!is_string($raw) || strlen($raw) > 2000000) {
            jupyterPluginsReply(413, ['error' => 'La ficha supera el tamaño permitido.']);
            return;
        }
        $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        $action = $data['action'] ?? '';
        $id = $data['id'] ?? '';
        if (!in_array($action, ['put', 'remove'], true) || !is_string($id)
            || ($id !== '' && !preg_match('/^[a-f0-9]{32}$/D', $id)) || ($action === 'remove' && $id === '')) throw new InvalidArgumentException();
        if ($action === 'put' && !is_array($data['entry'] ?? null)) throw new InvalidArgumentException();
        jupyterPluginWrite($owner, $action, $id, $action === 'put' ? jupyterPluginEntry($data['entry']) : null);
        jupyterPluginsReply(200, ['ok' => true]);
    } catch (DomainException) {
        jupyterPluginsReply(403, ['error' => 'Solo la cuenta que publicó la ficha puede modificarla.']);
    } catch (InvalidArgumentException | JsonException) {
        jupyterPluginsReply(400, ['error' => 'Revisa los datos de la ficha y el tamaño del Markdown (máximo 512 KB).']);
    } catch (OverflowException) {
        jupyterPluginsReply(413, ['error' => 'El catálogo compartido alcanzó su límite de almacenamiento.']);
    } catch (Throwable) {
        jupyterPluginsReply(503, ['error' => 'El catálogo compartido no está disponible.']);
    }
}
