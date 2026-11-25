<?php
declare(strict_types=1);
/**
 * Verificación de cédula dominicana para Hashcod Pro (EntryCheckout, docs/PRO_CEDULA.md).
 *
 *  1. Dígito verificador: la cédula de la JCE tiene 11 dígitos y el último se calcula con el algoritmo de Luhn (pesos 1 y 2
 *     sobre los diez primeros). Se comprueba aquí, sin depender de nadie.
 *  2. Registro de la DGII: el listado oficial de contribuyentes cargado en Admin › Negocio › Listado DGII
 *     (dgii-registry-lib.php), consultado en local; si no hay listado cargado, la consulta pública de RNC / cédula de MegaPlus (https://rnc.megaplus.com.do/, código MIT en
 *     github.com/nsmdeveloper/api_consulta_rnc_cedula_dgii). Si la cédula está inscrita como contribuyente, la DGII devuelve
 *     su nombre y estado. Que no esté inscrita no significa que la cédula no exista: muchas personas no son contribuyentes.
 *
 * Privacidad: la cédula no se guarda (ni en disco ni en caché) y el nombre se devuelve enmascarado («Juan C. P.»), para que
 * la persona se reconozca sin que el formulario sirva para averiguar nombres ajenos. La API se limita por IP.
 */

const CEDULA_DGII_DEFAULT_ENDPOINT = 'https://rnc.megaplus.com.do/api/consulta';

/** Solo dígitos; null si no son exactamente 11. */
function cedulaDigits(mixed $value): ?string {
    if (!is_string($value) || strlen($value) > 32) return null;
    $digits = preg_replace('/\D+/', '', $value);
    return strlen($digits) === 11 ? $digits : null;
}

/** Dígito verificador de la JCE (Luhn sobre los 10 primeros dígitos, pesos 1, 2, 1, 2…). */
function cedulaChecksumOk(string $digits): bool {
    if (!preg_match('/^\d{11}$/D', $digits) || $digits === '00000000000') return false;
    $sum = 0;
    for ($i = 0; $i < 10; $i++) {
        $n = (int)$digits[$i] * ($i % 2 === 0 ? 1 : 2);
        $sum += $n > 9 ? $n - 9 : $n;
    }
    return (10 - $sum % 10) % 10 === (int)$digits[10];
}

function cedulaFormat(string $digits): string {
    return substr($digits, 0, 3) . '-' . substr($digits, 3, 7) . '-' . substr($digits, 10);
}

/** «JUAN CARLOS PEREZ GOMEZ» → «Juan C. P. G.» */
function cedulaMaskName(string $name): string {
    $words = preg_split('/\s+/u', trim($name), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    if (!$words) return '';
    $first = mb_convert_case(mb_strtolower(array_shift($words), 'UTF-8'), MB_CASE_TITLE, 'UTF-8');
    $initials = array_map(static fn(string $w): string => mb_strtoupper(mb_substr($w, 0, 1, 'UTF-8'), 'UTF-8') . '.', array_slice($words, 0, 4));
    return trim($first . ' ' . implode(' ', $initials));
}

/**
 * Consulta la DGII. Devuelve ['status' => found|not_found|unavailable, 'name' => enmascarado, 'state' => ACTIVO…].
 * HASHCOD_CEDULA_DGII_ENDPOINT cambia el servicio (pruebas o un espejo propio); «off» desactiva la consulta.
 */
function cedulaDgiiLookup(string $digits): array {
    $endpoint = trim((string)(getenv('HASHCOD_CEDULA_DGII_ENDPOINT') ?: CEDULA_DGII_DEFAULT_ENDPOINT));
    if ($endpoint === 'off') return ['status' => 'unavailable'];
    // Primero el listado oficial de la DGII cargado en el Admin (dgii-registry-lib.php): respuesta local, la cédula no sale.
    if (getenv('HASHCOD_CEDULA_DGII_LISTADO') !== '0') {
        require_once __DIR__ . '/dgii-registry-lib.php';
        $local = dgiiRegLookup($digits);
        if ($local !== null) return $local;
    }
    if (!preg_match('~^https?://~', $endpoint)) return ['status' => 'unavailable'];
    $ch = curl_init($endpoint . '?' . http_build_query(['rnc' => $digits]));
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 7, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP, CURLOPT_MAXFILESIZE => 65536,
        CURLOPT_HTTPHEADER => ['Accept: application/json'], CURLOPT_USERAGENT => 'hashcod-checkout/1',
    ]);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $data = is_string($raw) && strlen($raw) <= 65536 ? json_decode($raw, true) : null;
    if (!is_array($data)) return ['status' => 'unavailable'];
    $consulted = preg_replace('/\D+/', '', (string)($data['rnc_consultado'] ?? $data['cedula_rnc'] ?? ''));
    if ($code === 200 && ($data['error'] ?? true) === false && $consulted === $digits) {
        $name = is_string($data['nombre_razon_social'] ?? null) ? $data['nombre_razon_social'] : '';
        $state = is_string($data['estado'] ?? null) ? mb_strtoupper(trim($data['estado']), 'UTF-8') : '';
        return ['status' => 'found', 'name' => cedulaMaskName($name), 'state' => preg_match('/^[\p{L} ]{1,30}$/u', $state) ? $state : ''];
    }
    if ($code === 404 && ($data['error'] ?? false) === true) return ['status' => 'not_found'];
    return ['status' => 'unavailable'];
}

/** Resultado completo para el formulario del Pro. */
function cedulaVerify(mixed $value): array {
    $digits = cedulaDigits($value);
    if ($digits === null) return ['valid' => false, 'reason' => 'length'];
    $checksum = cedulaChecksumOk($digits);
    $dgii = cedulaDgiiLookup($digits);
    // Si la DGII la tiene inscrita, la cédula es real aunque sea de las antiguas que no cumplen el dígito verificador.
    $valid = $checksum || $dgii['status'] === 'found';
    return ['valid' => $valid, 'cedula' => cedulaFormat($digits), 'checksum' => $checksum, 'dgii' => $dgii] + ($valid ? [] : ['reason' => 'checksum']);
}
