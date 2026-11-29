<?php
declare(strict_types=1);
// Account-owned, explicit saves. This namespace has no expiry and no local fallback.
const HCE_LIBRARY_NS = 'code-editor-files';
const HCE_LIBRARY_MAX = 60;
const HCE_FILE_MAX = 524288;
const HCE_LIBRARY_BYTES = 8388608;
function hceLibraryKey(string $uid): string { return hash('sha256', 'code-editor-files-v1|' . $uid); }
function hceLibraryId($id): bool { return is_string($id) && preg_match('/^[a-f0-9]{32}$/D', $id) === 1; }
function hceLibraryFile($raw): array {
    if (!is_array($raw) || !hceLibraryId($raw['id'] ?? null) || !is_string($raw['name'] ?? null) || !is_string($raw['doc'] ?? null)) throw new DomainException('Archivo inválido.', 400);
    $name = $raw['name']; $doc = $raw['doc'];
    if ($name === '' || strlen($name) > 512 || preg_match('/[\x00-\x1f\x7f\\\\:*?"<>|]/', $name)) throw new DomainException('Nombre inválido.', 400);
    foreach (explode('/', $name) as $part) if (trim($part) === '' || $part === '.' || $part === '..') throw new DomainException('Ruta inválida.', 400);
    if (strlen($doc) > HCE_FILE_MAX) throw new DomainException('El archivo supera 512 KiB.', 413);
    $highlighted = [];
    foreach (array_slice(is_array($raw['highlighted'] ?? null) ? $raw['highlighted'] : [], 0, 10000) as $line) if (is_int($line) && $line >= 1 && $line <= 524289) $highlighted[] = $line;
    return ['id'=>$raw['id'],'name'=>$name,'doc'=>$doc,'highlighted'=>array_values(array_unique($highlighted))];
}
function hceLibraryDecode(?string $raw): array {
    if ($raw === null) return [];
    $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($data)) throw new RuntimeException('Invalid library');
    return $data;
}
function hceLibraryMetadata(array $file): array {
    return array_intersect_key($file, array_flip(['id','name','revision','updatedAt'])) + ['bytes'=>strlen($file['doc'])];
}
function hceLibraryMutate(array $files, array $body): array {
    $action = $body['action'] ?? '';
    $id = $action === 'save' ? ($body['file']['id'] ?? null) : ($body['id'] ?? null);
    if (!hceLibraryId($id)) throw new DomainException('Identificador inválido.', 400);
    $old = $files[$id] ?? null;
    $expected = $body['revision'] ?? null;
    if ($expected !== ($old['revision'] ?? null)) throw new DomainException('El archivo cambió en otro dispositivo. Vuelve a abrir la versión guardada.', 409);
    if ($action === 'delete') {
        if (!$old) throw new DomainException('Archivo no encontrado.', 404);
        unset($files[$id]);
        return [$files, null];
    }
    if ($action !== 'save') throw new DomainException('Acción inválida.', 400);
    $file = hceLibraryFile($body['file'] ?? null);
    if (!$old && count($files) >= HCE_LIBRARY_MAX) throw new DomainException('Límite de 60 archivos guardados.', 413);
    foreach ($files as $otherId => $other) if ($otherId !== $id && $other['name'] === $file['name']) throw new DomainException('Ya existe un archivo guardado con ese nombre.', 409);
    $file['revision'] = bin2hex(random_bytes(16));
    $file['updatedAt'] = gmdate('c');
    $files[$id] = $file;
    if (strlen(json_encode($files, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR)) > HCE_LIBRARY_BYTES) throw new DomainException('La biblioteca supera 8 MiB.', 413);
    return [$files, hceLibraryMetadata($file)];
}
