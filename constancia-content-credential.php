<?php
declare(strict_types=1);
/**
 * Content credential (sidecar manifest, inspired by C2PA): a W3C credential signed by the issuer (eddsa-jcs-2022, same
 * did.json key) that binds the content — the SHA-512 of the file, or of every file of a batch — to how it was made
 * (IPTC digital source type, the signed AI provenance) and to its constancia (number, fingerprint, verify URL).
 *
 * It is derived only from the signed credential and the batch manifest already in the .cod, and signed with
 * proof.created = the constancia's validFrom, so the same constancia always yields the same bytes (Ed25519 is
 * deterministic). No holder data. Not embedded in the binary yet: it travels next to the file as a sidecar,
 * "HC-….content-credential.json", and verifies with the SDK like any constancia credential.
 */
require_once __DIR__ . '/constancia-lib.php';

/** aiUse => IPTC digital source type term (the same names C2PA uses), published under the platform's own https domain. */
const CONSTANCIA_DIGITAL_SOURCE = ['none' => 'digitalCreation', 'assisted' => 'compositeWithTrainedAlgorithmicMedia', 'generated' => 'trainedAlgorithmicMedia'];
const CONSTANCIA_DIGITAL_SOURCE_LABEL = [
    'digitalCreation' => 'Creado por una persona con herramientas digitales, sin IA generativa.',
    'compositeWithTrainedAlgorithmicMedia' => 'Obra humana que incorpora contenido generado por IA (asistido).',
    'trainedAlgorithmicMedia' => 'Generado por un modelo de IA a partir de un prompt.',
];

function constanciaDigitalSourceUrl(string $term): string {
    return 'https://' . constanciaDomain() . '/vocab/digital-source-type#' . $term;
}

/** GET /vocab/digital-source-type: the vocabulary those https URLs point to (JSON, public). */
function constanciaDigitalSourceVocab(): void {
    $terms = [];
    foreach (CONSTANCIA_DIGITAL_SOURCE_LABEL as $term => $label) $terms[] = ['id' => constanciaDigitalSourceUrl($term), 'term' => $term, 'iptcTerm' => $term, 'definition' => $label];
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: public, max-age=86400');
    header('Access-Control-Allow-Origin: *');
    header('X-Content-Type-Options: nosniff');
    echo json_encode(['id' => 'https://' . constanciaDomain() . '/vocab/digital-source-type', 'title' => 'Tipo de origen digital (términos IPTC, usados también por C2PA)', 'terms' => $terms], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
}

/** The signed content credential for a constancia row (with its .cod), or null when the package is unreadable. */
function constanciaContentCredential(array $row): ?array {
    $files = constanciaReadCod((string)($row['cod'] ?? '')) ?? [];
    $bytes = (string)($files['credential.json'] ?? '');
    $signed = $bytes !== '' ? json_decode($bytes, true) : null;
    if (!is_array($signed) || !is_array($signed['credentialSubject'] ?? null)) return null;
    $pair = constanciaIssuerKeypair();
    if ($pair === null) return null;

    $subject = $signed['credentialSubject'];
    $asset = $subject['asset'] ?? [];
    $declaration = $subject['declaration'] ?? [];
    $aiUse = (string)($declaration['aiUse'] ?? 'none');
    $source = constanciaDigitalSourceUrl(CONSTANCIA_DIGITAL_SOURCE[$aiUse] ?? CONSTANCIA_DIGITAL_SOURCE['none']);
    $provenance = is_array($declaration['aiProvenance'] ?? null) ? $declaration['aiProvenance'] : null;
    $perFile = [];
    foreach ((array)($declaration['aiProvenanceFiles'] ?? []) as $p) if (is_array($p) && isset($p['path'])) $perFile[(string)$p['path']] = array_diff_key($p, ['path' => 1]);

    // the content: one file, or every file of the batch (its Merkle root is the constancia's digest)
    $ingredients = [];
    $manifest = isset($files['manifest.json']) ? json_decode($files['manifest.json'], true) : null;
    if (is_array($manifest) && $manifest) {
        foreach ($manifest as $f) {
            $path = (string)($f['path'] ?? '');
            $entry = ['path' => $path, 'digest' => ['alg' => 'SHA-512', 'value' => strtolower((string)($f['sha512'] ?? ''))], 'digitalSourceType' => $source];
            $p = $perFile[$path] ?? $provenance;
            if ($p) $entry['aiProvenance'] = $p;
            $ingredients[] = $entry;
        }
    }
    $number = (string)$row['number'];
    $fingerprint = hash('sha512', $bytes);
    $action = ['action' => 'c2pa.created', 'when' => (string)$signed['validFrom'], 'digitalSourceType' => $source];
    if ($provenance && isset($provenance['generator'])) $action['softwareAgent'] = $provenance['generator'];
    $content = ['name' => (string)($asset['name'] ?? ''), 'type' => (string)($asset['type'] ?? ''), 'version' => (string)($asset['version'] ?? ''),
        'digest' => $asset['digest'] ?? null, 'merkleRoot' => $asset['merkleRoot'] ?? null, 'digitalSourceType' => $source];
    if ($provenance) $content['aiProvenance'] = $provenance;
    if ($ingredients) $content['files'] = $ingredients;

    $document = ['@context' => ['https://www.w3.org/ns/credentials/v2'],
        'id' => 'urn:hashcod:content-credential:' . $number,
        'type' => ['VerifiableCredential', 'HashcodContentCredential'],
        'issuer' => (string)$signed['issuer'],
        'validFrom' => (string)$signed['validFrom'],
        'credentialSubject' => [
            'format' => 'hashcod-content-credential/1',
            'claimGenerator' => 'Hashcod Constancias',
            'content' => $content,
            'actions' => [$action],
            'constancia' => ['number' => $number, 'fingerprint' => $fingerprint, 'aiUse' => $aiUse,
                'verifyUrl' => constanciaVerifyUrl($number, $fingerprint),
                'credentialUrl' => 'https://' . constanciaDomain() . '/api/constancia/public/' . $number . '.jsonld'],
        ]];
    // deterministic: created = the constancia's own date, so every download is byte-identical
    $vm = constanciaIssuerDid() . '#' . constanciaKeyId();
    $config = constanciaProofConfig($document, $vm, (string)$signed['validFrom']);
    $sig = sodium_crypto_sign_detached(constanciaProofHashData($document, $config), sodium_crypto_sign_secretkey($pair));
    unset($config['@context']);
    $config['proofValue'] = 'z' . constanciaBase58Encode($sig);
    return $document + ['proof' => $config];
}

/** Sends HC-….content-credential.json (JCS bytes). $public adds CORS for anyone; the owner download stays private. */
function constanciaContentCredentialSend(array $row, bool $public): void {
    $doc = constanciaContentCredential($row);
    if ($doc === null) { constanciaJson(['ok' => false, 'error' => 'No se pudo generar la credencial de contenido.'], 500); return; }
    $bytes = constanciaJcs($doc);
    header('Content-Type: application/vc+ld+json; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $row['number'] . '.content-credential.json"');
    header('Content-Length: ' . strlen($bytes));
    header('Cache-Control: ' . ($public ? 'public, max-age=300' : 'private, no-store'));
    if ($public) header('Access-Control-Allow-Origin: *');
    header('X-Content-Type-Options: nosniff');
    echo $bytes;
}
