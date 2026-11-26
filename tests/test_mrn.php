<?php
/**
 * OpencriptG › MRN (hashcod-mrn-lib.php): almacén de MRN cifradas (la plataforma solo guarda el sobre), comprobación de que la MRN
 * que se asigna es la del sobre, RAG local (BM25) que propone skills por rol con su cita, y el conector de RAGFlow (solo HTTPS)
 * contra un servidor HTTPS local que responde con el formato de la referencia de su API (prueba de contrato).
 *
 *   HASHCOD_STATE_DATABASE_URL=postgres://… php tests/test_mrn.php      (sin ella usa archivos en un directorio temporal)
 */
declare(strict_types=1);
require __DIR__ . '/fixtures/https-test.php'; $tls = hcodTestTls();
putenv('L8_DATA_ENCRYPTION_KEY=' . (getenv('L8_DATA_ENCRYPTION_KEY') ?: str_repeat('e', 64)));
putenv('RAGFLOW_URL'); putenv('RAGFLOW_API_KEY');
putenv('ADMIN_SEARCH_PYTHON=/nonexistent');   // sin modelos: BM25 (lo que corre en cualquier servidor)
require_once __DIR__ . '/../hashcod-mrn-lib.php';

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function clean(): void {
    foreach ([MRN_VAULT_NS, MRN_RAG_NS] as $ns) {
        if (sharedKvEnabled()) { foreach (sharedKvList($ns, '', 5000) as $k) sharedKvDelete($ns, $k); }
        else exec('rm -rf ' . escapeshellarg(__DIR__ . '/../data_storage/' . $ns));
    }
}
clean();

// --- almacén: solo sobres cifrados
$model = random_bytes(900);
$head = ['v' => 1, 'kind' => 'ocg-mrn', 'name' => 'Equipo de seguridad', 'codeId' => 'abc', 'codeLabel' => 'AES-256 Base64', 'codeFp' => '0123456789abcdef',
    'modelSha256' => hash('sha256', $model), 'created' => gmdate('c')];
$env = ['v' => 1, 'alg' => 'AES-256-GCM', 'kdf' => 'argon2id', 't' => 3, 'm' => 65536, 'p' => 4, 'salt' => base64_encode(random_bytes(16)),
    'nonce' => base64_encode(random_bytes(12)), 'header' => base64_encode(json_encode($head)), 'ct' => base64_encode(random_bytes(1200))];
[$bad, $err] = mrnVaultStore(['model_base64' => base64_encode($model), 'metadata' => []], []);
check($bad === null && $err !== '', 'una MRN en claro no se guarda (no es un sobre)');
[$bad2] = mrnVaultStore($env + ['model_base64' => base64_encode($model)], []);
check($bad2 === null, 'un sobre con campos de más (p. ej. la MRN al lado) se rechaza');
[$bad3] = mrnVaultStore(array_merge($env, ['alg' => 'AES-128-CBC']), []);
check($bad3 === null, 'otro algoritmo se rechaza');
[$item, $err] = mrnVaultStore($env, ['roles' => ['Developer', 'Security'], 'skills' => 9, 'precision' => 1, 'arquitectura' => 'MRN A-02', 'rag' => true]);
check($item !== null && $item['name'] === 'Equipo de seguridad' && $item['code']['fp'] === '0123456789abcdef' && $item['roles'] === ['Developer', 'Security'], 'el sobre se guarda con su resumen');
check(!str_contains(json_encode(mrnVaultItems()), $env['ct']), 'la lista no lleva el contenido cifrado');
check(mrnVaultEnvelope($item['id']) === $env, 'el sobre vuelve intacto para abrirlo en OpencriptG');
check(mrnMatchesVault($item, base64_encode($model)) && !mrnMatchesVault($item, base64_encode(random_bytes(900))), 'al asignar, solo vale la MRN exacta del sobre (SHA-256)');
mrnVaultAssigned($item['id'], '11111111-2222-3333-4444-555555555555', 'cuenta@ejemplo.com', str_repeat('a', 64));
check((mrnVaultItem($item['id'])['assignments'][0]['email'] ?? '') === 'cuenta@ejemplo.com', 'la asignación queda anotada');
check(mrnVaultDelete($item['id']) && mrnVaultEnvelope($item['id']) === null && mrnVaultItems() === [], 'borrar quita el sobre');

// --- RAG local: skills propuestas con su cita
$puestos = "# Desarrollador backend\n\nBuscamos un desarrollador backend para la plataforma.\n\nRequisitos:\n- Python\n- PostgreSQL\n- Docker y Kubernetes\n- APIs REST\n\nDeseable: Go, Redis.\n\n"
    . "# Analista de seguridad\n\nEl analista de seguridad protege los sistemas.\n\nHabilidades: criptografía, auditoría de código, análisis de vulnerabilidades, OWASP\n\n";
$cvs = "## Perfil: diseñadora gráfica\n\nExperiencia en Figma, tipografía y diseño de interfaces.\n\nHerramientas: Illustrator, Photoshop\n";
[$d1, $e1] = mrnRagAdd('Puestos 2026.md', $puestos);
[$d2] = mrnRagAdd('CV diseño.md', $cvs);
[$dup, $dupErr] = mrnRagAdd('copia.md', $puestos);
check($d1 !== null && $d1['chunks'] >= 2 && $d2 !== null, 'los documentos se parten en fragmentos');
check($dup === null && str_contains($dupErr, 'ya está'), 'el mismo documento no se añade dos veces');
$prop = mrnRagPropose(['Desarrollador backend', 'Analista de seguridad', 'Diseñadora gráfica']);
$names = fn(int $i) => array_map(fn($s) => $s['skill'], $prop[$i]['skills']);
check(!array_intersect(['criptografía', 'owasp', 'figma'], $names(0)) && !array_intersect(['python', 'figma'], $names(1)) && !array_intersect(['python', 'criptografía'], $names(2)), 'las skills de un rol no se mezclan con las de otro');
check(count(array_intersect(['python', 'postgresql', 'docker', 'kubernetes', 'apis rest'], $names(0))) >= 4, 'backend: python, postgresql, docker, kubernetes… (' . implode(', ', $names(0)) . ')');
check(count(array_intersect(['criptografía', 'auditoría de código', 'análisis de vulnerabilidades', 'owasp'], $names(1))) >= 3, 'seguridad: criptografía, auditoría… (' . implode(', ', $names(1)) . ')');
check(count(array_intersect(['figma', 'tipografía', 'illustrator', 'photoshop'], $names(2))) >= 3, 'diseño: figma, illustrator… (' . implode(', ', $names(2)) . ')');
$py = array_values(array_filter($prop[0]['skills'], fn($s) => $s['skill'] === 'python'))[0] ?? [];
check(($py['docs'][0] ?? '') === 'Puestos 2026.md' && str_contains($py['cita'] ?? '', 'Python'), 'cada skill trae el documento y la cita de donde sale');
$all = array_merge(...array_map(fn($r) => array_map(fn($s) => $s, $r['skills']), $prop));
check(array_filter($all, fn($s) => !str_contains(adminSearchFold(implode(' ', array_column($prop, 'rol')) . ' ' . $puestos . $cvs), adminSearchFold($s['skill']))) === [], 'nada se inventa: toda skill propuesta está escrita en un documento');
check($prop[0]['motor'] === 'BM25', 'sin modelos ni RAGFlow, el motor es BM25 local');
check(mrnRagDelete($d2['id']) && count(mrnRagDocs()) === 1, 'borrar un documento');

// --- propuestas limpias: sin numeración, palabras vacías al borde, calificativos sueltos ni verbos auxiliares
$matriz = "# Conocimiento estructurado\n\nCriterios:\n- 1.1. Comunicación científica\n- medio\n- bajo según el\n- estar pendiente\n- frecuencia elevada\n- Privacidad de datos\n- 2.3 Análisis estadístico\n- Revisión por pares\n";
[$dm] = mrnRagAdd('Matriz.md', $matriz);
$ce = array_map(fn($x) => $x['skill'], mrnRagPropose(['Conocimiento estructurado'])[0]['skills']);
check(!array_intersect(['medio', 'bajo según el', 'estar pendiente', 'frecuencia elevada', 'bajo'], $ce), 'sin ruido: ni «medio», ni «bajo según el», ni «estar pendiente» (' . implode(', ', $ce) . ')');
check(count(array_intersect(['comunicación científica', 'privacidad de datos', 'análisis estadístico', 'revisión por pares'], $ce)) === 4, 'y con lo útil, sin su numeración «1.1.»');
mrnRagDelete($dm['id']);

// --- RAGFlow: solo HTTPS, y el contrato de su API
putenv('RAGFLOW_URL=http://ragflow.example'); putenv('RAGFLOW_API_KEY=k');
check(!mrnRagflowEnabled(), 'RAGFlow por http:// no se usa');
$tmp = sys_get_temp_dir() . '/mrn_rf_' . getmypid(); mkdir($tmp, 0700, true);
file_put_contents("$tmp/rf.php", <<<'PHP'
<?php
// Respuestas con el formato de docs/references/http_api_reference.md de RAGFlow (code 0 + data)
$log = __DIR__ . '/calls.jsonl'; $uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH); $m = $_SERVER['REQUEST_METHOD'];
file_put_contents($log, json_encode(['m' => $m, 'uri' => $_SERVER['REQUEST_URI'], 'auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? '', 'body' => file_get_contents('php://input'), 'files' => array_map(fn($f) => $f['name'], $_FILES)]) . "\n", FILE_APPEND);
header('Content-Type: application/json');
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer clave-rf') { echo json_encode(['code' => 109, 'message' => 'Authentication error']); exit; }
if ($m === 'GET' && $uri === '/api/v1/datasets') { echo json_encode(['code' => 0, 'data' => []]); exit; }
if ($m === 'POST' && $uri === '/api/v1/datasets') { echo json_encode(['code' => 0, 'data' => ['id' => '3b4de7d4241d11f0a6a79f24fc270c7f', 'name' => 'hashcod-mrn']]); exit; }
if ($m === 'POST' && preg_match('#^/api/v1/datasets/3b4de7d4241d11f0a6a79f24fc270c7f/documents$#', $uri)) { echo json_encode(['code' => 0, 'data' => [['id' => 'b330ec2e91ec11efbc510242ac120004', 'name' => $_FILES['file']['name'] ?? '', 'run' => 'UNSTART']]]); exit; }
if ($m === 'POST' && preg_match('#/chunks$#', $uri)) { echo json_encode(['code' => 0]); exit; }
if ($m === 'POST' && $uri === '/api/v1/retrieval') { echo json_encode(['code' => 0, 'data' => ['chunks' => [['content' => "Requisitos:\n- Rust\n- WebAssembly", 'document_keyword' => 'Puestos RF.md', 'similarity' => 0.91]], 'total' => 1]]); exit; }
if ($m === 'DELETE') { echo json_encode(['code' => 0]); exit; }
echo json_encode(['code' => 100, 'message' => 'ruta no esperada']);
PHP);
[$url, $srv] = hcodHttpsServe("$tmp/rf.php", $tmp);
putenv("RAGFLOW_URL=$url"); putenv('RAGFLOW_API_KEY=clave-rf');
check(mrnRagflowEnabled(), 'RAGFlow por https:// con clave se activa');
[$d3] = mrnRagAdd('Puestos RF.md', "# Ingeniero de sistemas\n\nRequisitos:\n- Rust\n- WebAssembly\n");
$calls = array_map(fn($l) => json_decode($l, true), file("$tmp/calls.jsonl"));
check(($d3['ragflow'] ?? '') === 'b330ec2e91ec11efbc510242ac120004' && $calls[0]['auth'] === 'Bearer clave-rf', 'el documento se sube a RAGFlow con la clave (Bearer) y queda su id');
check(count(array_filter($calls, fn($c) => str_ends_with(parse_url($c['uri'], PHP_URL_PATH), '/chunks') && str_contains($c['body'], 'b330ec2e91ec11efbc510242ac120004'))) === 1, 'y se manda a analizar (POST …/chunks con su id)');
$rf = mrnRagPropose(['Ingeniero de sistemas']);
check($rf[0]['motor'] === 'RAGFlow' && in_array('rust', array_column($rf[0]['skills'], 'skill'), true) && ($rf[0]['skills'][0]['docs'][0] ?? '') === 'Puestos RF.md', 'con RAGFlow, la búsqueda usa /api/v1/retrieval y cita su documento');
putenv('RAGFLOW_API_KEY=otra');
$fallback = mrnRagPropose(['Desarrollador backend']);
check($fallback[0]['motor'] === 'BM25' && $fallback[0]['skills'], 'si RAGFlow rechaza la clave o se cae, sigue el RAG local');
hcodHttpsStop($srv); exec('rm -r ' . escapeshellarg($tmp));
putenv('RAGFLOW_URL'); putenv('RAGFLOW_API_KEY');
clean();
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
