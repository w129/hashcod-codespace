<?php
declare(strict_types=1);

require_once __DIR__ . '/topt-gate.php';
require_once __DIR__ . '/../../secrets.php';

const RSA_RESEARCH_MAX_BODY = 4096;
const RSA_RESEARCH_HTTP_TIMEOUT = 10;
const RSA_RESEARCH_AI_TIMEOUT = 28;
const RSA_AI_KEY_COOKIE = 'rsa_ai_key_v1';
const RSA_AI_KEY_TTL = 7200;

/**
 * Curated open-source GitHub repositories that support each stage of
 * scientific article verification, evidence traceability, and reproducibility.
 */
function rsaCuratedGithubTools(): array {
    return [
        [
            'repo' => 'Future-House/paper-qa',
            'url' => 'https://github.com/Future-House/paper-qa',
            'role' => 'RAG científico con trazabilidad de citas y detección de retractaciones',
            'coverage' => 'Rastreo exacto de evidencia por pasaje, tablas, figuras y verificación de citas.',
        ],
        [
            'repo' => 'grobidOrg/grobid',
            'url' => 'https://github.com/grobidOrg/grobid',
            'role' => 'Extracción estructurada TEI-XML de PDFs científicos',
            'coverage' => 'Identifica secciones, páginas, figuras, tablas, menciones de software y datasets (datastet).',
        ],
        [
            'repo' => 'Imbad0202/academic-research-skills',
            'url' => 'https://github.com/Imbad0202/academic-research-skills',
            'role' => 'Revisión por pares multi-agente y matriz de trazabilidad',
            'coverage' => 'Auditoría de afirmaciones, verificación contra OpenAlex/Semantic Scholar/Crossref y reproducibilidad.',
        ],
        [
            'repo' => 'LocalCitationNetwork/LocalCitationNetwork.github.io',
            'url' => 'https://github.com/LocalCitationNetwork/LocalCitationNetwork.github.io',
            'role' => 'Grafos de citación y detección de estudios con datos compartidos',
            'coverage' => 'Cruza metadatos de OpenAlex, Semantic Scholar y Crossref para detectar redes y solapamientos.',
        ],
        [
            'repo' => 'federicodeponte/opendraft',
            'url' => 'https://github.com/federicodeponte/opendraft',
            'role' => 'Verificación determinista de referencias científicas',
            'coverage' => 'Comprueba DOIs y referencias frente a Crossref, OpenAlex y Semantic Scholar.',
        ],
    ];
}

function rsaHttpGet(string $url, array $headers = [], int $timeout = RSA_RESEARCH_HTTP_TIMEOUT): array {
    $ch = curl_init($url);
    if ($ch === false) {
        return ['ok' => false, 'status' => 0, 'body' => ''];
    }
    $defaultHeaders = [
        'User-Agent: HashcodReviewScientificArticle/1.0 (+https://hashcodcodespace.dev/review-scientific-article)',
        'Accept: application/json, application/atom+xml, text/xml;q=0.9',
    ];
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 3,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_HTTPHEADER => array_merge($defaultHeaders, $headers),
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if (!is_string($body) || $status < 200 || $status >= 300) {
        return ['ok' => false, 'status' => $status, 'body' => is_string($body) ? $body : ''];
    }
    return ['ok' => true, 'status' => $status, 'body' => $body];
}

function rsaHttpPostJson(string $url, array $headers, array $payload, int $timeout = RSA_RESEARCH_AI_TIMEOUT): array {
    $ch = curl_init($url);
    if ($ch === false) {
        return ['ok' => false, 'status' => 0, 'body' => ''];
    }
    $encoded = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($encoded)) {
        curl_close($ch);
        return ['ok' => false, 'status' => 0, 'body' => ''];
    }
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $encoded,
        CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_HTTPHEADER => array_merge(['Content-Type: application/json'], $headers),
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [
        'ok' => is_string($body) && $status >= 200 && $status < 300,
        'status' => $status,
        'body' => is_string($body) ? $body : '',
    ];
}

function rsaReconstructAbstract(?array $inverted): string {
    if (!is_array($inverted) || $inverted === []) {
        return '';
    }
    $positions = [];
    foreach ($inverted as $word => $indices) {
        if (!is_string($word) || !is_array($indices)) continue;
        foreach ($indices as $idx) {
            if (is_int($idx) && $idx >= 0 && $idx < 1200) {
                $positions[$idx] = $word;
            }
        }
    }
    if ($positions === []) return '';
    ksort($positions);
    return trim(preg_replace('/\s+/', ' ', implode(' ', $positions)) ?? '');
}

function rsaExtractGithubUrls(string $text): array {
    if ($text === '') return [];
    preg_match_all('#https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#i', $text, $m);
    $found = [];
    foreach ($m[1] ?? [] as $slug) {
        $clean = rtrim($slug, '.,;:)');
        if (str_ends_with(strtolower($clean), '.git')) {
            $clean = substr($clean, 0, -4);
        }
        $key = strtolower($clean);
        if (!isset($found[$key])) {
            $found[$key] = [
                'repo' => $clean,
                'url' => 'https://github.com/' . $clean,
            ];
        }
    }
    return array_values($found);
}

function rsaFetchOpenAlex(string $topic, int $limit): array {
    $url = 'https://api.openalex.org/works?search=' . rawurlencode($topic)
        . '&filter=has_abstract:true&per-page=' . $limit
        . '&sort=relevance_score:desc';
    $res = rsaHttpGet($url);
    if (!$res['ok']) return [];
    $json = json_decode($res['body'], true);
    if (!is_array($json['results'] ?? null)) return [];

    $papers = [];
    foreach ($json['results'] as $w) {
        if (!is_array($w)) continue;
        $title = trim((string)($w['display_name'] ?? $w['title'] ?? ''));
        if ($title === '') continue;
        $abstract = rsaReconstructAbstract(is_array($w['abstract_inverted_index'] ?? null) ? $w['abstract_inverted_index'] : null);
        $authors = [];
        foreach (array_slice((array)($w['authorships'] ?? []), 0, 5) as $a) {
            $name = trim((string)($a['author']['display_name'] ?? ''));
            if ($name !== '') $authors[] = $name;
        }
        $doiRaw = trim((string)($w['doi'] ?? ''));
        $doi = preg_replace('#^https?://doi\.org/#i', '', $doiRaw) ?? '';
        $openAlexId = basename((string)($w['id'] ?? ''));
        $venue = trim((string)($w['primary_location']['source']['display_name'] ?? ''));
        $oaUrl = trim((string)($w['open_access']['oa_url'] ?? $w['primary_location']['pdf_url'] ?? $w['primary_location']['landing_page_url'] ?? $doiRaw));
        $refs = [];
        foreach (array_slice((array)($w['referenced_works'] ?? []), 0, 40) as $rw) {
            if (is_string($rw) && $rw !== '') $refs[] = basename($rw);
        }
        $papers[] = [
            'source' => 'OpenAlex',
            'externalId' => $doi !== '' ? ('DOI:' . $doi) : ('OpenAlex:' . $openAlexId),
            'doi' => $doi,
            'title' => $title,
            'year' => (int)($w['publication_year'] ?? 0),
            'venue' => $venue !== '' ? $venue : 'OpenAlex Indexed Source',
            'authors' => $authors,
            'citedBy' => (int)($w['cited_by_count'] ?? 0),
            'openAccess' => !empty($w['open_access']['is_oa']),
            'url' => $oaUrl !== '' ? $oaUrl : (string)($w['id'] ?? ''),
            'abstract' => mb_substr($abstract, 0, 2600),
            'githubLinks' => rsaExtractGithubUrls($abstract . ' ' . $oaUrl),
            'referencedWorks' => $refs,
        ];
    }
    return $papers;
}

function rsaFetchArxiv(string $topic, int $limit): array {
    $url = 'https://export.arxiv.org/api/query?search_query=all:' . rawurlencode($topic)
        . '&start=0&max_results=' . $limit . '&sortBy=relevance&sortOrder=descending';
    $res = rsaHttpGet($url);
    if (!$res['ok'] || trim($res['body']) === '') return [];

    $prev = libxml_use_internal_errors(true);
    $xml = simplexml_load_string($res['body']);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    if ($xml === false) return [];

    $papers = [];
    foreach ($xml->entry as $entry) {
        $title = trim(preg_replace('/\s+/', ' ', (string)$entry->title) ?? '');
        if ($title === '') continue;
        $summary = trim(preg_replace('/\s+/', ' ', (string)$entry->summary) ?? '');
        $idUrl = trim((string)$entry->id);
        $arxivId = basename(parse_url($idUrl, PHP_URL_PATH) ?: $idUrl);
        $published = (string)$entry->published;
        $year = preg_match('/^(\d{4})/', $published, $ym) ? (int)$ym[1] : 0;
        $authors = [];
        foreach ($entry->author as $au) {
            $name = trim((string)$au->name);
            if ($name !== '') $authors[] = $name;
            if (count($authors) >= 5) break;
        }
        $pdfUrl = $idUrl;
        foreach ($entry->link as $lnk) {
            if ((string)$lnk['title'] === 'pdf' && (string)$lnk['href'] !== '') {
                $pdfUrl = (string)$lnk['href'];
                break;
            }
        }
        $papers[] = [
            'source' => 'arXiv',
            'externalId' => 'arXiv:' . $arxivId,
            'doi' => '',
            'title' => $title,
            'year' => $year,
            'venue' => 'arXiv Preprint',
            'authors' => $authors,
            'citedBy' => 0,
            'openAccess' => true,
            'url' => $pdfUrl,
            'abstract' => mb_substr($summary, 0, 2600),
            'githubLinks' => rsaExtractGithubUrls($summary),
            'referencedWorks' => [],
        ];
    }
    return $papers;
}

function rsaFetchTopicGithubRepos(string $topic): array {
    $q = trim($topic) . ' scientific OR paper OR reproducibility OR benchmark';
    $url = 'https://api.github.com/search/repositories?q=' . rawurlencode($q) . '&sort=stars&order=desc&per_page=4';
    $headers = ['Accept: application/vnd.github+json'];
    $ghToken = trim((string)secretGet('GITHUB_TOKEN', ''));
    if ($ghToken !== '') {
        $headers[] = 'Authorization: Bearer ' . $ghToken;
    }
    $res = rsaHttpGet($url, $headers, 6);
    if (!$res['ok']) return [];
    $json = json_decode($res['body'], true);
    if (!is_array($json['items'] ?? null)) return [];
    $out = [];
    foreach ($json['items'] as $it) {
        if (!is_array($it)) continue;
        $full = trim((string)($it['full_name'] ?? ''));
        $html = trim((string)($it['html_url'] ?? ''));
        if ($full === '' || $html === '') continue;
        $out[] = [
            'repo' => $full,
            'url' => $html,
            'stars' => (int)($it['stargazers_count'] ?? 0),
            'language' => (string)($it['language'] ?? 'N/A'),
            'description' => mb_substr(trim((string)($it['description'] ?? '')), 0, 180),
        ];
    }
    return $out;
}

function rsaFetchPapers(string $topic, int $limit): array {
    $fixturePath = trim((string)getenv('RSA_RESEARCH_FIXTURE_FILE'));
    if ($fixturePath !== '' && is_file($fixturePath)) {
        $fixture = json_decode((string)file_get_contents($fixturePath), true);
        if (is_array($fixture['papers'] ?? null)) {
            return [
                'papers' => array_slice($fixture['papers'], 0, $limit),
                'topicRepos' => is_array($fixture['topicRepos'] ?? null) ? $fixture['topicRepos'] : [],
                'sourcesQueried' => ['Fixture (Test Mode)'],
            ];
        }
    }

    $oa = rsaFetchOpenAlex($topic, $limit);
    $ax = rsaFetchArxiv($topic, max(2, (int)ceil($limit / 2)));
    $topicRepos = rsaFetchTopicGithubRepos($topic);

    $seen = [];
    $merged = [];
    foreach (array_merge($oa, $ax) as $p) {
        $key = strtolower(preg_replace('/[^a-z0-9]+/i', '', (string)($p['title'] ?? '')) ?? '');
        if ($key === '' || isset($seen[$key])) continue;
        $seen[$key] = true;
        $merged[] = $p;
        if (count($merged) >= $limit) break;
    }

    foreach ($merged as $idx => &$p) {
        $p['articleId'] = sprintf('ART-%02d', $idx + 1);
    }
    unset($p);

    return [
        'papers' => $merged,
        'topicRepos' => $topicRepos,
        'sourcesQueried' => ['OpenAlex', 'arXiv', 'GitHub'],
    ];
}

function rsaSampieriSystemPrompt(): string {
    return <<<'PROMPT'
You are a senior scientific peer-review auditor applying Hernández-Sampieri, Fernández-Collado & Baptista-Lucio (Metodología de la Investigación, 6th Ed.) strictly.

RUBRIC (Sampieri 6th Ed.):
1. CLASSIFY APPROACH & SCOPE:
   - Quantitative (Deductive): Exploratory | Descriptive | Correlational (warn on spurious correlations) | Explanatory (causal).
   - Qualitative (Inductive): Grounded Theory, Ethnography, Narrative, Phenomenology, Action Research. No statistical generalization.
   - Mixed: Sequential (DEXPLOS/DEXPLIS/DITRAS) or Concurrent (DITRIAC/DIAC).
2. VERIFY METHODOLOGICAL COHERENCE (Red Flags):
   - Causal claims REQUIRE an Experimental design (IV manipulation, DV measurement, control/internal validity, random assignment/matching). Non-experimental or pre-experimental designs CANNOT prove causality -> flag OVERCLAIMED.
   - Probabilistic sampling supports statistical generalization; non-probabilistic or qualitative samples CANNOT generalize to broader populations -> flag OVERCLAIMED.
   - Quantitative rigor: operationalization, reliability, validity, objectivity, statistical fit (parametric vs non-parametric, effect size).
   - Qualitative rigor: dependability, credibility, transferability, confirmability, triangulation, saturation.
3. EVIDENCE TRACEABILITY & HONESTY:
   - Every claim must cite the exact articleId and exact available location (e.g., "ART-01 · Resumen, oración 2" or "ART-01 · Metadatos DOI / Repositorio GitHub").
   - NEVER fabricate page numbers, table numbers, or code execution results that are not present in the provided input. When full PDF text, raw data, or runnable code is not provided, explicitly grade as "No se puede evaluar" and record those items under dataAndCodeVerification.notExecutable and gaps.missingInformation.

Return ONLY valid JSON (no markdown fences) in Spanish with this exact top-level schema:
{
  "reports": [
    {
      "articleId": "ART-01",
      "sampieri": {
        "approach": "Cuantitativo | Cualitativo | Mixto",
        "scope": "Exploratorio | Descriptivo | Correlacional | Explicativo | Inductivo",
        "design": "string",
        "sampling": "string",
        "redFlags": ["string"]
      },
      "summary": "string (<= 150 words)",
      "mainClaims": ["string"],
      "evidenceVerification": [
        {
          "claimNumber": 1,
          "claim": "string",
          "verdict": "Respaldada | Parcialmente respaldada | No respaldada | No se puede evaluar",
          "sampieriGrade": "SUPPORTED | OVERCLAIMED | UNSUPPORTED",
          "location": "ART-01 · Sección / ubicación exacta",
          "rationale": "string"
        }
      ],
      "dataAndCodeVerification": {
        "verified": ["string"],
        "failed": ["string"],
        "notExecutable": ["string"]
      },
      "gaps": {
        "documentedProblems": ["string"],
        "missingInformation": ["string"]
      },
      "authorQuestions": ["string"],
      "recommendation": {
        "decision": "Aceptar | Revisión menor | Revisión mayor | Rechazar",
        "confidence": 75,
        "rationale": "string"
      }
    }
  ],
  "aiSynthesis": {
    "headline": "Titular ejecutivo sobre el estado de la evidencia del tema buscado",
    "overview": "Síntesis analítica en español (2-4 oraciones) redactada por la IA sobre los artículos recuperados, el patrón metodológico dominante según Sampieri 6ª Ed. y el grado de reproducibilidad.",
    "searchStrategy": ["Criterios y fuentes analizadas (OpenAlex, arXiv, GitHub)"],
    "keyTakeaways": ["Hallazgo clave 1 citando ART-01", "Hallazgo clave 2 citando ART-02"]
  },
  "aiDiscoveredArticles": [
    {
      "title": "Título exacto de un artículo científico real relevante sobre el tema que NO esté ya en la lista de entrada (ej. revistas Nature, Science, IEEE, PubMed, Lancet, ACM, SciELO)",
      "authors": ["Autor 1", "Autor 2"],
      "year": 2023,
      "venue": "Revista o conferencia científica",
      "doi": "DOI si estás seguro, o cadena vacía",
      "approachSampieri": "Cuantitativo | Cualitativo | Mixto",
      "whyRelevant": "Por qué la IA propone este artículo para ampliar la revisión científica",
      "keyFinding": "Hallazgo principal del artículo"
    }
  ],
  "collectionSummary": {
    "contradictoryFindings": ["string"],
    "sharedDataStudies": ["string"],
    "additionalEvidenceNeeded": ["string"]
  }
}
PROMPT;
}

function rsaAiProviders(): array {
    return [
        'groq' => [
            'label' => 'Groq',
            'defaultModel' => trim((string)secretGet('RSA_GROQ_MODEL', 'openai/gpt-oss-120b')),
            'url' => 'https://api.groq.com/openai/v1/chat/completions',
            'style' => 'openai',
        ],
        'openrouter' => [
            'label' => 'OpenRouter',
            'defaultModel' => trim((string)secretGet('RSA_OPENROUTER_MODEL', 'meta-llama/llama-3.3-70b-instruct:free')),
            'url' => 'https://openrouter.ai/api/v1/chat/completions',
            'style' => 'openrouter',
        ],
        'gemini' => [
            'label' => 'Google Gemini',
            'defaultModel' => trim((string)secretGet('RSA_GEMINI_MODEL', 'gemini-2.0-flash')),
            'url' => 'https://generativelanguage.googleapis.com/v1beta/models/',
            'style' => 'gemini',
        ],
        'openai' => [
            'label' => 'OpenAI',
            'defaultModel' => trim((string)secretGet('RSA_OPENAI_MODEL', 'gpt-4o-mini')),
            'url' => 'https://api.openai.com/v1/chat/completions',
            'style' => 'openai',
        ],
        'anthropic' => [
            'label' => 'Anthropic',
            'defaultModel' => trim((string)secretGet('RSA_ANTHROPIC_MODEL', 'claude-sonnet-4-20250514')),
            'url' => 'https://api.anthropic.com/v1/messages',
            'style' => 'anthropic',
        ],
    ];
}

function rsaValidModelName(string $model): bool {
    return $model !== '' && strlen($model) <= 96 && (bool)preg_match('/^[A-Za-z0-9._:\/-]+$/', $model);
}

function rsaNormalizeProviderModel(string $provider, string $model): string {
    $providers = rsaAiProviders();
    $fallback = $providers[$provider]['defaultModel'] ?? $model;
    if (!rsaValidModelName($model)) {
        return $fallback;
    }
    if ($provider === 'groq') {
        $deprecated = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct'];
        if (in_array(strtolower($model), $deprecated, true)) {
            return $fallback;
        }
    }
    return $model;
}

function rsaSetUserAiKey(string $provider, string $model, string $apiKey): void {
    $now = time();
    $exp = $now + RSA_AI_KEY_TTL;
    $sealed = mldsaSeal([
        'kind' => RSA_AI_KEY_COOKIE,
        'iat' => $now,
        'exp' => $exp,
        'host' => mldsaHost(),
        'ua' => mldsaUa(),
        'proof' => rsaToptProof(),
        'provider' => $provider,
        'model' => rsaNormalizeProviderModel($provider, $model),
        'key' => secretsEncrypt($apiKey),
    ]);
    mldsaCookie(RSA_AI_KEY_COOKIE, $sealed, $exp);
    $_COOKIE[RSA_AI_KEY_COOKIE] = $sealed;
}

function rsaReadUserAiKey(): ?array {
    $raw = (string)($_COOKIE[RSA_AI_KEY_COOKIE] ?? '');
    if ($raw === '' || strlen($raw) > 8192) return null;
    $data = mldsaOpen($raw);
    if (!is_array($data)) return null;
    if (($data['kind'] ?? '') !== RSA_AI_KEY_COOKIE) return null;
    if ((int)($data['exp'] ?? 0) <= time()) return null;
    if (!hash_equals((string)($data['host'] ?? ''), mldsaHost())) return null;
    if (!hash_equals((string)($data['ua'] ?? ''), mldsaUa())) return null;
    if (!hash_equals((string)($data['proof'] ?? ''), rsaToptProof())) return null;

    $provider = (string)($data['provider'] ?? '');
    $providers = rsaAiProviders();
    if (!isset($providers[$provider])) return null;
    $key = secretsDecrypt((string)($data['key'] ?? ''));
    if (!is_string($key) || $key === '') return null;
    $model = rsaNormalizeProviderModel($provider, (string)($data['model'] ?? ''));
    return [
        'provider' => $provider,
        'model' => $model,
        'apiKey' => $key,
    ];
}

function rsaClearUserAiKey(): void {
    mldsaCookie(RSA_AI_KEY_COOKIE, '', time() - 3600);
    unset($_COOKIE[RSA_AI_KEY_COOKIE]);
}

function rsaServerConfiguredProviders(): array {
    $out = [];
    $providers = rsaAiProviders();
    $candidates = [
        'groq' => trim((string)secretGet('GROQ_API_KEY', '')),
        'openrouter' => trim((string)secretGet('OPENROUTER_API_KEY', '')),
        'gemini' => trim((string)(secretGet('GEMINI_API_KEY', '') ?: secretGet('GOOGLE_API_KEY', ''))),
        'openai' => trim((string)secretGet('OPENAI_API_KEY', '')),
        'anthropic' => trim((string)secretGet('ANTHROPIC_API_KEY', '')),
    ];
    foreach ($candidates as $name => $key) {
        if ($key !== '') {
            $out[] = [
                'provider' => $name,
                'model' => $providers[$name]['defaultModel'],
                'apiKey' => $key,
            ];
        }
    }
    return $out;
}

function rsaInvokeProvider(string $provider, string $model, string $apiKey, string $systemPrompt, string $userMsg): array {
    $providers = rsaAiProviders();
    if (!isset($providers[$provider])) {
        return ['ok' => false, 'status' => 400, 'reason' => 'Proveedor no soportado.'];
    }
    $meta = $providers[$provider];
    $style = $meta['style'];

    if ($style === 'gemini') {
        $url = $meta['url'] . rawurlencode($model) . ':generateContent?key=' . rawurlencode($apiKey);
        $res = rsaHttpPostJson($url, [], [
            'systemInstruction' => ['parts' => [['text' => $systemPrompt]]],
            'contents' => [['role' => 'user', 'parts' => [['text' => $userMsg]]]],
            'generationConfig' => [
                'temperature' => 0.15,
                'maxOutputTokens' => 6000,
                'responseMimeType' => 'application/json',
            ],
        ]);
        if (!$res['ok']) {
            return ['ok' => false, 'status' => $res['status'], 'reason' => rsaFriendlyAiError($provider, $res['status'])];
        }
        $parsed = json_decode($res['body'], true);
        $text = (string)($parsed['candidates'][0]['content']['parts'][0]['text'] ?? '');
        $decoded = rsaExtractJsonObject($text);
        if ($decoded === null) {
            return ['ok' => false, 'status' => 502, 'reason' => 'La respuesta de ' . $meta['label'] . ' no devolvió JSON válido.'];
        }
        return ['ok' => true, 'data' => $decoded];
    }

    if ($style === 'anthropic') {
        $res = rsaHttpPostJson($meta['url'], [
            'x-api-key: ' . $apiKey,
            'anthropic-version: 2023-06-01',
        ], [
            'model' => $model,
            'max_tokens' => 6000,
            'temperature' => 0.15,
            'system' => $systemPrompt,
            'messages' => [['role' => 'user', 'content' => $userMsg]],
        ]);
        if (!$res['ok']) {
            return ['ok' => false, 'status' => $res['status'], 'reason' => rsaFriendlyAiError($provider, $res['status'])];
        }
        $parsed = json_decode($res['body'], true);
        $text = (string)($parsed['content'][0]['text'] ?? '');
        $decoded = rsaExtractJsonObject($text);
        if ($decoded === null) {
            return ['ok' => false, 'status' => 502, 'reason' => 'La respuesta de ' . $meta['label'] . ' no devolvió JSON válido.'];
        }
        return ['ok' => true, 'data' => $decoded];
    }

    // OpenAI-compatible (Groq, OpenRouter, OpenAI)
    $headers = ['Authorization: Bearer ' . $apiKey];
    if ($style === 'openrouter') {
        $headers[] = 'HTTP-Referer: https://hashcodcodespace.dev/review-scientific-article';
        $headers[] = 'X-Title: Hashcod Review Scientific Article';
    }
    $modelsToTry = [$model];
    if ($provider === 'groq') {
        foreach (['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] as $fb) {
            if (!in_array($fb, $modelsToTry, true)) {
                $modelsToTry[] = $fb;
            }
        }
    }

    $lastStatus = 0;
    foreach ($modelsToTry as $tryModel) {
        $maxTokens = ($provider === 'groq') ? 3500 : 5000;
        $body = [
            'model' => $tryModel,
            'max_tokens' => $maxTokens,
            'temperature' => 0.15,
            'messages' => [
                ['role' => 'system', 'content' => $systemPrompt],
                ['role' => 'user', 'content' => $userMsg],
            ],
        ];
        if ($provider !== 'openrouter') {
            $body['response_format'] = ['type' => 'json_object'];
        }
        $res = rsaHttpPostJson($meta['url'], $headers, $body);
        $lastStatus = $res['status'];
        if (!$res['ok']) {
            if ($provider === 'groq' && in_array($res['status'], [400, 404, 413, 429], true)) {
                // On 413 (request too large for TPM), also retry once with smaller max_tokens on the next model
                continue;
            }
            return ['ok' => false, 'status' => $res['status'], 'reason' => rsaFriendlyAiError($provider, $res['status'])];
        }
        $parsed = json_decode($res['body'], true);
        $text = (string)($parsed['choices'][0]['message']['content'] ?? '');
        $decoded = rsaExtractJsonObject($text);
        if ($decoded !== null) {
            return ['ok' => true, 'model' => $tryModel, 'data' => $decoded];
        }
    }
    return ['ok' => false, 'status' => $lastStatus ?: 502, 'reason' => rsaFriendlyAiError($provider, $lastStatus ?: 502)];
}

function rsaFriendlyAiError(string $provider, int $status): string {
    $label = rsaAiProviders()[$provider]['label'] ?? ucfirst($provider);
    if ($status === 401 || $status === 403) {
        return $label . ' rechazó la API key (HTTP ' . $status . '). Verifica que la clave sea correcta y esté activa.';
    }
    if ($status === 404) {
        return $label . ' indicó que el modelo seleccionado no está disponible en tu plan (HTTP 404). Prueba con openai/gpt-oss-120b o openai/gpt-oss-20b.';
    }
    if ($status === 413) {
        return $label . ' indicó que la consulta superó el límite de tokens por minuto de tu plan (HTTP 413). Prueba reduciendo «Artículos» a 2 o 3.';
    }
    if ($status === 429) {
        return $label . ' alcanzó temporalmente su límite de solicitudes (HTTP 429).';
    }
    if ($status === 0) {
        return 'No se pudo conectar a tiempo con ' . $label . '.';
    }
    return $label . ' devolvió un error temporal (HTTP ' . $status . ').';
}

function rsaCallLlmAudit(string $topic, string $approachFilter, array $papers): array {
    $inputPayload = [
        'topic' => $topic,
        'requestedApproach' => $approachFilter,
        'articles' => array_map(static function (array $p): array {
            return [
                'articleId' => $p['articleId'],
                'externalId' => $p['externalId'],
                'title' => $p['title'],
                'year' => $p['year'],
                'venue' => $p['venue'],
                'authors' => array_slice((array)($p['authors'] ?? []), 0, 3),
                'citedBy' => $p['citedBy'],
                'openAccess' => $p['openAccess'],
                'url' => $p['url'],
                'githubLinks' => $p['githubLinks'],
                'abstract' => mb_substr((string)($p['abstract'] ?? ''), 0, 900),
            ];
        }, $papers),
    ];
    $userMsg = "Audita estrictamente la siguiente colección de artículos científicos según la rúbrica Sampieri 6ª Ed.:\n"
        . json_encode($inputPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $systemPrompt = rsaSampieriSystemPrompt();
    $lastNotice = '';

    // 1. User-supplied BYOK key (AES-256-GCM encrypted inside HttpOnly cookie) takes priority
    $userKey = rsaReadUserAiKey();
    if ($userKey !== null) {
        $attempt = rsaInvokeProvider($userKey['provider'], $userKey['model'], $userKey['apiKey'], $systemPrompt, $userMsg);
        if (!empty($attempt['ok'])) {
            $usedModel = (string)($attempt['model'] ?? $userKey['model']);
            return [
                'ok' => true,
                'engine' => $userKey['provider'] . ':' . $usedModel . ' (tu API key)',
                'aiStatus' => [
                    'usedAi' => true,
                    'provider' => $userKey['provider'],
                    'model' => $usedModel,
                    'source' => 'user_key',
                    'notice' => '',
                ],
                'data' => $attempt['data'],
            ];
        }
        $lastNotice = (string)($attempt['reason'] ?? 'No se pudo completar con tu API key.');
    }

    // 2. Server-side environment keys (Groq first, then OpenRouter, Gemini, OpenAI, Anthropic)
    foreach (rsaServerConfiguredProviders() as $cfg) {
        $attempt = rsaInvokeProvider($cfg['provider'], $cfg['model'], $cfg['apiKey'], $systemPrompt, $userMsg);
        if (!empty($attempt['ok'])) {
            $usedModel = (string)($attempt['model'] ?? $cfg['model']);
            return [
                'ok' => true,
                'engine' => $cfg['provider'] . ':' . $usedModel,
                'aiStatus' => [
                    'usedAi' => true,
                    'provider' => $cfg['provider'],
                    'model' => $usedModel,
                    'source' => 'server_env',
                    'notice' => $lastNotice,
                ],
                'data' => $attempt['data'],
            ];
        }
        if ($lastNotice === '') {
            $lastNotice = (string)($attempt['reason'] ?? '');
        }
    }

    if ($lastNotice === '') {
        $lastNotice = 'No hay una API key de Groq u otro proveedor configurada todavía; añade tu clave gratuita de Groq en «Configurar API Key» para activar la síntesis generativa con IA.';
    }

    return [
        'ok' => false,
        'engine' => 'deterministic-sampieri-6ed',
        'aiStatus' => [
            'usedAi' => false,
            'provider' => 'deterministic',
            'model' => 'sampieri-6ed-local',
            'source' => 'deterministic',
            'notice' => $lastNotice,
        ],
        'data' => null,
    ];
}

function rsaAiKeyHandleApi(): void {
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'OPTIONS') {
        header('Allow: GET, POST, DELETE, OPTIONS');
        http_response_code(204);
        return;
    }
    if (!rsaToptAuthorized()) {
        rsaToptJson(401, ['ok' => false, 'code' => 'topt_required', 'error' => 'TOPT verification required.']);
        return;
    }

    $providers = rsaAiProviders();
    $serverConfigured = rsaServerConfiguredProviders();
    $serverPrimary = $serverConfigured[0] ?? null;

    if ($method === 'GET') {
        $userKey = rsaReadUserAiKey();
        $providerDefaults = [];
        foreach ($providers as $k => $v) {
            $providerDefaults[$k] = [
                'label' => $v['label'],
                'defaultModel' => $v['defaultModel'],
            ];
        }
        rsaToptJson(200, [
            'ok' => true,
            'hasUserKey' => $userKey !== null,
            'provider' => $userKey['provider'] ?? ($serverPrimary['provider'] ?? 'groq'),
            'model' => $userKey['model'] ?? ($serverPrimary['model'] ?? $providers['groq']['defaultModel']),
            'serverProvider' => $serverPrimary['provider'] ?? null,
            'serverModel' => $serverPrimary['model'] ?? null,
            'providers' => $providerDefaults,
        ]);
        return;
    }

    $secFetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
    if (
        !mldsaOriginAllowed()
        || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0
        || in_array($secFetchSite, ['cross-site', 'same-site'], true)
    ) {
        rsaToptJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        return;
    }

    if ($method === 'DELETE') {
        rsaClearUserAiKey();
        rsaToptJson(200, [
            'ok' => true,
            'hasUserKey' => false,
            'serverProvider' => $serverPrimary['provider'] ?? null,
            'serverModel' => $serverPrimary['model'] ?? null,
        ]);
        return;
    }

    if ($method !== 'POST') {
        header('Allow: GET, POST, DELETE, OPTIONS');
        rsaToptJson(405, ['ok' => false, 'error' => 'Method not allowed.']);
        return;
    }

    $rate = securityRateAllowSliding('rsa_ai_key_save', 10, 300);
    if (empty($rate['allowed'])) {
        $retry = max(1, (int)($rate['retry_after'] ?? 60));
        header('Retry-After: ' . $retry);
        rsaToptJson(429, ['ok' => false, 'error' => 'Too many key updates. Please wait a moment.']);
        return;
    }

    $raw = file_get_contents('php://input', false, null, 0, 2048);
    $body = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($body)) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Invalid JSON body.']);
        return;
    }

    $provider = strtolower(trim((string)($body['provider'] ?? 'groq')));
    if (!isset($providers[$provider])) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Proveedor no soportado.']);
        return;
    }

    $apiKey = trim((string)($body['apiKey'] ?? ''));
    if (strlen($apiKey) < 16 || strlen($apiKey) > 256 || preg_match('/\s/', $apiKey)) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Introduce una API key válida (sin espacios, mínimo 16 caracteres).']);
        return;
    }

    $model = trim((string)($body['model'] ?? ''));
    if ($model === '') {
        $model = $providers[$provider]['defaultModel'];
    } elseif (!rsaValidModelName($model)) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Nombre de modelo inválido.']);
        return;
    }

    rsaSetUserAiKey($provider, $model, $apiKey);
    rsaToptJson(200, [
        'ok' => true,
        'hasUserKey' => true,
        'provider' => $provider,
        'model' => $model,
    ]);
}

function rsaExtractJsonObject(string $raw): ?array {
    $clean = trim($raw);
    $clean = preg_replace('/^```(?:json)?\s*/i', '', $clean) ?? $clean;
    $clean = preg_replace('/\s*```$/', '', $clean) ?? $clean;
    $decoded = json_decode($clean, true);
    if (is_array($decoded) && is_array($decoded['reports'] ?? null)) {
        return $decoded;
    }
    $first = strpos($clean, '{');
    $last = strrpos($clean, '}');
    if ($first !== false && $last !== false && $last > $first) {
        $slice = substr($clean, $first, $last - $first + 1);
        $decoded = json_decode($slice, true);
        if (is_array($decoded) && is_array($decoded['reports'] ?? null)) {
            return $decoded;
        }
    }
    return null;
}

function rsaSplitSentences(string $text): array {
    $clean = trim(preg_replace('/\s+/', ' ', $text) ?? '');
    if ($clean === '') return [];
    $parts = preg_split('/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ0-9])/', $clean) ?: [$clean];
    $out = [];
    foreach ($parts as $s) {
        $s = trim($s);
        if (mb_strlen($s) >= 24) $out[] = $s;
    }
    return $out !== [] ? $out : [$clean];
}

function rsaTruncateWords(string $text, int $maxWords): string {
    $words = preg_split('/\s+/', trim($text)) ?: [];
    if (count($words) <= $maxWords) return trim($text);
    return implode(' ', array_slice($words, 0, $maxWords)) . '…';
}

/**
 * Deterministic, strictly grounded Sampieri 6th Ed. analyzer used when no
 * external LLM key is configured or upstream AI is unavailable.
 */
function rsaBuildDeterministicAudit(string $topic, array $papers): array {
    $reports = [];
    $datasetMentions = [];
    $positiveFindings = [];
    $cautiousFindings = [];

    foreach ($papers as $p) {
        $artId = (string)$p['articleId'];
        $extId = (string)$p['externalId'];
        $abstract = (string)($p['abstract'] ?? '');
        $lower = strtolower($p['title'] . ' ' . $abstract);

        $hasQuant = (bool)preg_match('/\b(p\s*[<=>]|anova|regression|correlation|dataset|benchmark|accuracy|f1|auc|n\s*=\s*\d+|randomized|trial|statistically|significant|model|experiment)\b/i', $lower);
        $hasQual = (bool)preg_match('/\b(interview|ethnograph|grounded theory|phenomenolog|qualitative|thematic analysis|narrative|case study|saturation|triangulation)\b/i', $lower);
        $hasExperimental = (bool)preg_match('/\b(randomized|random assignment|rct|controlled trial|ablation|control group|manipulat|intervention)\b/i', $lower);
        $hasCausalClaim = (bool)preg_match('/\b(causes|causal|proves|demonstrates that|leads to|improves|reduces|increases|outperforms)\b/i', $lower);
        $hasNonProb = (bool)preg_match('/\b(convenience sample|volunteers|case study|single center|observational|cross-sectional|retrospective|survey)\b/i', $lower);
        $hasNumbers = (bool)preg_match('/(\d+(?:\.\d+)?%|\bn\s*=\s*\d+|\bp\s*[<=>]\s*0?\.\d+)/i', $abstract);
        $hasCode = !empty($p['githubLinks']);

        if ($hasQuant && $hasQual) {
            $approach = 'Mixto';
            $scope = 'Integrado (DITRIAC / Secuencial)';
            $design = 'Diseño mixto con evidencia cuantitativa y cualitativa (requiere verificar secuencia en texto completo)';
        } elseif ($hasQual) {
            $approach = 'Cualitativo';
            $scope = 'Inductivo / Comprensivo';
            $design = 'Diseño cualitativo (sin generalización estadística; requiere saturación y triangulación)';
        } else {
            $approach = 'Cuantitativo';
            $scope = $hasExperimental ? 'Explicativo (Causal)' : ($hasCausalClaim ? 'Correlacional / Explicativo presunto' : 'Descriptivo / Correlacional');
            $design = $hasExperimental
                ? 'Experimental / Cuasi-experimental con control referido en resumen'
                : 'No experimental u observacional (o diseño no explicitado en el resumen)';
        }

        $sampling = $hasNonProb
            ? 'Muestreo no probabilístico u observacional (no permite generalización estadística directa)'
            : ($hasQuant ? 'No especificado en el resumen (verificar si es probabilístico en sección Métodos)' : 'Muestreo teórico / intencional (cualitativo)');

        $redFlags = [];
        if ($hasCausalClaim && !$hasExperimental) {
            $redFlags[] = 'Posible sobredimensionamiento causal (OVERCLAIMED): emplea lenguaje causal/de mejora sin evidenciar asignación aleatoria ni grupo control en el resumen.';
        }
        if ($hasNonProb) {
            $redFlags[] = 'Muestra no probabilística o retrospectiva: cualquier extrapolación poblacional requiere cautela (Sampieri 6ª Ed.).';
        }
        if (!$hasCode) {
            $redFlags[] = 'Sin repositorio de código público vinculado en el resumen/metadatos: reproducibilidad computacional no verificable de forma directa.';
        }
        if (!$hasNumbers && $approach !== 'Cualitativo') {
            $redFlags[] = 'Ausencia de tamaños muestrales (n), p-valores o tamaños del efecto en el resumen.';
        }

        $sentences = rsaSplitSentences($abstract);
        $claims = [];
        $verifications = [];
        foreach (array_slice($sentences, 0, 3) as $sIdx => $sent) {
            $cNum = $sIdx + 1;
            $claims[] = $sent;
            $sentLower = strtolower($sent);
            $sentHasMetric = (bool)preg_match('/(\d+(?:\.\d+)?%|\bn\s*=\s*\d+|\bp\s*[<=>]|f1|auc|rmse|mae)/i', $sent);
            $sentHasCausal = (bool)preg_match('/\b(causes|proves|outperforms|improves|reduces|increases|demonstrates)\b/i', $sentLower);

            if ($sentHasCausal && !$hasExperimental) {
                $verdict = 'Parcialmente respaldada';
                $grade = 'OVERCLAIMED';
                $rationale = 'El resumen formula una afirmación de efecto o superioridad, pero no aporta diseño experimental completo ni tabla de significancia verificable en esta vista.';
            } elseif ($sentHasMetric) {
                $verdict = 'Parcialmente respaldada';
                $grade = 'SUPPORTED';
                $rationale = 'Reporta cifras empíricas en el resumen; requiere cotejar tablas, figuras y scripts originales para confirmación plena.';
            } else {
                $verdict = 'No se puede evaluar';
                $grade = 'UNSUPPORTED';
                $rationale = 'Afirmación contextual o conclusiva sin dato numérico ni figura/tabla adjunta en los metadatos públicos recuperados.';
            }

            $verifications[] = [
                'claimNumber' => $cNum,
                'claim' => $sent,
                'verdict' => $verdict,
                'sampieriGrade' => $grade,
                'location' => sprintf('%s (%s) · Resumen, oración %d', $artId, $extId, $cNum),
                'rationale' => $rationale,
            ];
        }

        $verifiedItems = [
            sprintf('Identificador y metadatos bibliográficos verificados vía %s (%s, %s).', $p['source'], $extId, $p['year'] ?: 's/f'),
        ];
        if ($p['openAccess']) {
            $verifiedItems[] = 'Acceso abierto disponible en fuente oficial para inspección del manuscrito completo.';
        }
        if ($hasCode) {
            $verifiedItems[] = 'Repositorio de código detectado en metadatos: ' . $p['githubLinks'][0]['url'];
        }

        $failedItems = [];
        if ($hasCausalClaim && !$hasExperimental) {
            $failedItems[] = 'Coherencia diseño vs. afirmación (Sampieri 6ª Ed.): lenguaje causal sin evidencia experimental explícita en el resumen.';
        }

        $notExecutable = [
            'Ejecución de scripts, notebooks y recálculo de tablas/figuras del manuscrito (no se adjunta entorno ejecutable ni dataset crudo en la API bibliográfica).',
        ];
        if (!$hasCode) {
            $notExecutable[] = 'Inspección archivo:línea del código fuente (no se localizó enlace a repositorio público en los metadatos del artículo).';
        }

        $documentedProblems = $redFlags !== []
            ? $redFlags
            : ['Sin inconsistencias metodológicas graves detectadas en el resumen; requiere auditoría del texto completo.'];

        $missingInfo = [
            'Texto completo de la sección Métodos, criterios de inclusión/exclusión y protocolo estadístico detallado.',
            'Tablas numéricas completas, figuras originales y materiales suplementarios para contraste 1:1.',
        ];
        if (!$hasCode) {
            $missingInfo[] = 'Enlace público al código fuente, semillas aleatorias y conjunto de datos para reproducibilidad independiente.';
        }

        $questions = [
            sprintf('Para %s: ¿qué diseño específico (experimental, cuasi-experimental o no experimental) y qué tipo de muestreo (probabilístico vs. no probabilístico) respaldan la afirmación principal?', $artId),
            '¿Pueden proporcionar los conjuntos de datos brutos, el código ejecutable con dependencias fijadas y la ubicación exacta (tabla/figura/archivo:línea) de cada métrica reportada?',
            '¿Se evaluaron supuestos estadísticos, tamaños del efecto e intervalos de confianza además de los valores descriptivos o p-valores?',
        ];

        $decision = ($hasCausalClaim && !$hasExperimental) || !$hasCode ? 'Revisión mayor' : 'Revisión menor';
        $confidence = $hasNumbers && $hasCode ? 72 : 58;
        $recRationale = $decision === 'Revisión mayor'
            ? 'Se requieren aclaraciones metodológicas (Sampieri 6ª Ed.) y publicación de datos/código verificables antes de aceptar.'
            : 'Estructura metodológica consistente en resumen; confirmar reproducibilidad en tablas, figuras y repositorio antes de decisión final.';

        $summaryLead = sprintf(
            '%s (%s, %s) aborda "%s" bajo un enfoque %s (%s). %s',
            $p['title'],
            $p['year'] ?: 's/f',
            $p['source'],
            $topic,
            strtolower($approach),
            strtolower($scope),
            $abstract !== '' ? $abstract : 'Sin resumen disponible en la fuente indexada.'
        );

        // Track cross-paper datasets & sentiment cues
        if (preg_match_all('/\b(imagenet|mimic-?iii|mimic-?iv|pubmed|uk biobank|coco|glue|mmlu|mnist|cifar|tcga|nhanes|wikipedia|common crawl|arxiv)\b/i', $lower, $dm)) {
            foreach (array_unique(array_map('strtoupper', $dm[1])) as $ds) {
                $datasetMentions[$ds][] = $artId;
            }
        }
        if (preg_match('/\b(outperforms|significant improvement|effective|positive effect|increases accuracy)\b/i', $lower)) {
            $positiveFindings[] = $artId . ' (' . $p['title'] . ')';
        }
        if (preg_match('/\b(limited|no significant|fails to|bias|overfit|challenge|inconsistent|inconclusive|caution)\b/i', $lower)) {
            $cautiousFindings[] = $artId . ' (' . $p['title'] . ')';
        }

        $reports[] = [
            'articleId' => $artId,
            'sampieri' => [
                'approach' => $approach,
                'scope' => $scope,
                'design' => $design,
                'sampling' => $sampling,
                'redFlags' => $redFlags,
            ],
            'summary' => rsaTruncateWords($summaryLead, 145),
            'mainClaims' => $claims,
            'evidenceVerification' => $verifications,
            'dataAndCodeVerification' => [
                'verified' => $verifiedItems,
                'failed' => $failedItems,
                'notExecutable' => $notExecutable,
            ],
            'gaps' => [
                'documentedProblems' => $documentedProblems,
                'missingInformation' => $missingInfo,
            ],
            'authorQuestions' => $questions,
            'recommendation' => [
                'decision' => $decision,
                'confidence' => $confidence,
                'rationale' => $recRationale,
            ],
        ];
    }

    $contradictions = [];
    if ($positiveFindings !== [] && $cautiousFindings !== []) {
        $contradictions[] = sprintf(
            'Tensión entre resultados favorables (%s) y limitaciones o hallazgos cautelosos/inconsistentes (%s): verificar si difieren en población, métricas o protocolo experimental.',
            implode('; ', array_slice($positiveFindings, 0, 2)),
            implode('; ', array_slice($cautiousFindings, 0, 2))
        );
    } else {
        $contradictions[] = 'No se detectaron contradicciones directas únicamente a partir de los resúmenes recuperados; contrastar tamaños del efecto y tablas completas al cargar los PDFs íntegros.';
    }

    $sharedData = [];
    foreach ($datasetMentions as $ds => $ids) {
        $uniqueIds = array_values(array_unique($ids));
        if (count($uniqueIds) >= 2) {
            $sharedData[] = sprintf('Dataset compartido "%s" referenciado en: %s.', $ds, implode(', ', $uniqueIds));
        }
    }
    // Also detect shared OpenAlex referenced_works across papers
    $refMap = [];
    foreach ($papers as $p) {
        foreach ($p['referencedWorks'] ?? [] as $rw) {
            $refMap[$rw][] = $p['articleId'];
        }
    }
    $sharedRefsCount = 0;
    $sharedPair = [];
    foreach ($refMap as $rw => $ids) {
        $u = array_values(array_unique($ids));
        if (count($u) >= 2) {
            $sharedRefsCount++;
            $pairKey = implode(' + ', $u);
            $sharedPair[$pairKey] = ($sharedPair[$pairKey] ?? 0) + 1;
        }
    }
    if ($sharedRefsCount > 0) {
        arsort($sharedPair);
        $topPair = (string)array_key_first($sharedPair);
        $sharedData[] = sprintf('Base bibliográfica compartida: %d referencias comunes detectadas (mayor solapamiento en %s).', $sharedRefsCount, $topPair);
    }
    if ($sharedData === []) {
        $sharedData[] = 'No se identificaron datasets compartidos explícitos en los resúmenes recuperados; confirmar en las secciones de Datos y Materiales Complementarios.';
    }

    $additionalEvidence = [
        'Manuscritos completos en PDF (parseables con GROBID / PaperQA2) para verificar tablas, figuras y p-valores exactos con número de página.',
        'Repositorios reproducibles con scripts, datos crudos y archivos de entorno fijados para ejecutar y validar los resultados numéricos.',
        'Declaración explícita de muestreo, potencia estadística y control de sesgos conforme a Sampieri 6ª Ed.',
    ];

    $takeaways = [];
    $withCode = 0;
    foreach ($reports as $rep) {
        $aid = (string)($rep['articleId'] ?? 'ART');
        $app = (string)($rep['sampieri']['approach'] ?? 'Cuantitativo');
        $dec = (string)($rep['recommendation']['decision'] ?? 'Revisión mayor');
        $firstClaim = (string)($rep['mainClaims'][0] ?? '');
        if ($firstClaim !== '') {
            $takeaways[] = sprintf('%s (%s · %s): %s', $aid, $app, $dec, rsaTruncateWords($firstClaim, 24));
        }
    }
    foreach ($papers as $p) {
        if (!empty($p['githubLinks'])) $withCode++;
    }

    $aiSynthesis = [
        'headline' => sprintf('Síntesis científica de "%s" (%d artículos auditados)', $topic, count($reports)),
        'overview' => sprintf(
            'Se recuperaron y auditaron %d artículos científicos sobre "%s" bajo la metodología de Hernández-Sampieri (6ª Ed.). %d de %d estudios incluyen enlace público a repositorio de código en sus metadatos; cada afirmación fue trazada a su identificador y ubicación exacta.',
            count($reports),
            $topic,
            $withCode,
            count($reports)
        ),
        'searchStrategy' => [
            'Consulta bibliográfica en OpenAlex + arXiv con filtro de resumen disponible.',
            'Detección automática de repositorios GitHub y datasets compartidos.',
            'Auditoría de coherencia diseño–afirmación–muestreo según Sampieri (6ª Ed.).',
        ],
        'keyTakeaways' => $takeaways,
    ];

    return [
        'reports' => $reports,
        'aiSynthesis' => $aiSynthesis,
        'collectionSummary' => [
            'contradictoryFindings' => $contradictions,
            'sharedDataStudies' => $sharedData,
            'additionalEvidenceNeeded' => $additionalEvidence,
        ],
    ];
}

function rsaResearchHandleApi(): void {
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'OPTIONS') {
        header('Allow: POST, OPTIONS');
        http_response_code(204);
        return;
    }
    if ($method !== 'POST') {
        header('Allow: POST, OPTIONS');
        rsaToptJson(405, ['ok' => false, 'error' => 'Method not allowed.']);
        return;
    }

    if (!rsaToptAuthorized()) {
        rsaToptJson(401, ['ok' => false, 'code' => 'topt_required', 'error' => 'TOPT verification required.']);
        return;
    }

    $secFetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
    if (
        !mldsaOriginAllowed()
        || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0
        || in_array($secFetchSite, ['cross-site', 'same-site'], true)
    ) {
        rsaToptJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        return;
    }

    $rate = securityRateAllowSliding('rsa_research_audit', 10, 300);
    if (empty($rate['allowed'])) {
        $retry = max(1, (int)($rate['retry_after'] ?? 60));
        header('Retry-After: ' . $retry);
        rsaToptJson(429, ['ok' => false, 'code' => 'rate_limited', 'retryAfter' => $retry, 'error' => 'Too many audit requests. Please wait before searching again.']);
        return;
    }

    $raw = file_get_contents('php://input', false, null, 0, RSA_RESEARCH_MAX_BODY);
    $body = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($body)) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Invalid JSON request body.']);
        return;
    }

    $topic = trim((string)($body['topic'] ?? ''));
    if (mb_strlen($topic) < 3 || mb_strlen($topic) > 240) {
        rsaToptJson(400, ['ok' => false, 'error' => 'Enter a scientific topic between 3 and 240 characters.']);
        return;
    }

    $limit = max(2, min(6, (int)($body['limit'] ?? 4)));
    $approach = strtolower(trim((string)($body['approach'] ?? 'auto')));
    if (!in_array($approach, ['auto', 'quantitative', 'qualitative', 'mixed'], true)) {
        $approach = 'auto';
    }

    $fetched = rsaFetchPapers($topic, $limit);
    $papers = $fetched['papers'];
    if ($papers === []) {
        rsaToptJson(200, [
            'ok' => true,
            'topic' => $topic,
            'engine' => 'none',
            'aiStatus' => ['usedAi' => false, 'provider' => 'none', 'model' => '', 'source' => 'none', 'notice' => ''],
            'aiSynthesis' => null,
            'sourcesQueried' => $fetched['sourcesQueried'],
            'articles' => [],
            'collectionSummary' => [
                'contradictoryFindings' => [],
                'sharedDataStudies' => [],
                'additionalEvidenceNeeded' => ['Intenta reformular el tema científico en inglés o con términos clave más amplios.'],
            ],
            'githubToolkit' => rsaCuratedGithubTools(),
            'topicRepos' => $fetched['topicRepos'],
        ]);
        return;
    }

    $aiResult = rsaCallLlmAudit($topic, $approach, $papers);
    $aiStatus = $aiResult['aiStatus'];
    if (!empty($aiResult['ok']) && is_array($aiResult['data'] ?? null)) {
        $engine = (string)$aiResult['engine'];
        $audit = $aiResult['data'];
    } else {
        $engine = 'deterministic-sampieri-6ed';
        $audit = rsaBuildDeterministicAudit($topic, $papers);
    }

    // Merge paper metadata with each structured audit report
    $reportById = [];
    foreach ((array)($audit['reports'] ?? []) as $rep) {
        if (is_array($rep) && is_string($rep['articleId'] ?? null)) {
            $reportById[$rep['articleId']] = $rep;
        }
    }

    $fallbackAll = null;
    $articlesOut = [];
    foreach ($papers as $p) {
        $id = $p['articleId'];
        $rep = $reportById[$id] ?? null;
        if ($rep === null) {
            if ($fallbackAll === null) {
                $fallbackAll = rsaBuildDeterministicAudit($topic, $papers);
            }
            foreach ($fallbackAll['reports'] as $fr) {
                if (($fr['articleId'] ?? '') === $id) {
                    $rep = $fr;
                    break;
                }
            }
        }
        $articlesOut[] = [
            'articleId' => $id,
            'externalId' => $p['externalId'],
            'source' => $p['source'],
            'doi' => $p['doi'],
            'title' => $p['title'],
            'year' => $p['year'],
            'venue' => $p['venue'],
            'authors' => $p['authors'],
            'citedBy' => $p['citedBy'],
            'openAccess' => $p['openAccess'],
            'url' => $p['url'],
            'githubLinks' => $p['githubLinks'],
            'report' => $rep,
        ];
    }

    $aiSynthesis = is_array($audit['aiSynthesis'] ?? null) ? $audit['aiSynthesis'] : null;
    if ($aiSynthesis === null) {
        if ($fallbackAll === null) {
            $fallbackAll = rsaBuildDeterministicAudit($topic, $papers);
        }
        $aiSynthesis = $fallbackAll['aiSynthesis'];
    }

    $rawDiscovered = is_array($audit['aiDiscoveredArticles'] ?? null) ? $audit['aiDiscoveredArticles'] : [];
    $isFixture = trim((string)getenv('RSA_RESEARCH_FIXTURE_FILE')) !== '';
    $aiDiscovered = rsaVerifyAiDiscoveredArticles($rawDiscovered, $papers, $topic, $isFixture);

    rsaToptJson(200, [
        'ok' => true,
        'topic' => $topic,
        'approachFilter' => $approach,
        'engine' => $engine,
        'aiStatus' => $aiStatus,
        'aiSynthesis' => $aiSynthesis,
        'aiDiscoveredArticles' => $aiDiscovered,
        'methodology' => 'Hernández-Sampieri, Fernández-Collado & Baptista-Lucio (6ª Ed.)',
        'sourcesQueried' => $fetched['sourcesQueried'],
        'articles' => $articlesOut,
        'collectionSummary' => $audit['collectionSummary'] ?? [
            'contradictoryFindings' => [],
            'sharedDataStudies' => [],
            'additionalEvidenceNeeded' => [],
        ],
        'githubToolkit' => rsaCuratedGithubTools(),
        'topicRepos' => $fetched['topicRepos'],
    ]);
}

function rsaNormalizeTitleKey(string $title): string {
    return strtolower(preg_replace('/[^a-z0-9]+/i', '', $title) ?? '');
}

function rsaTitleSimilarity(string $a, string $b): float {
    $ta = array_values(array_unique(array_filter(preg_split('/[^a-z0-9]+/i', strtolower($a)) ?: [], static fn(string $w): bool => strlen($w) >= 3)));
    $tb = array_values(array_unique(array_filter(preg_split('/[^a-z0-9]+/i', strtolower($b)) ?: [], static fn(string $w): bool => strlen($w) >= 3)));
    if ($ta === [] || $tb === []) return 0.0;
    $inter = count(array_intersect($ta, $tb));
    return $inter / max(1, min(count($ta), count($tb)));
}

function rsaLookupCrossrefByTitle(string $title): ?array {
    $url = 'https://api.crossref.org/works?query.bibliographic=' . rawurlencode($title) . '&rows=1';
    $res = rsaHttpGet($url, ['Accept: application/json'], 4);
    if (!$res['ok']) return null;
    $json = json_decode($res['body'], true);
    $item = $json['message']['items'][0] ?? null;
    if (!is_array($item)) return null;
    $crTitle = trim((string)($item['title'][0] ?? ''));
    if ($crTitle === '' || rsaTitleSimilarity($title, $crTitle) < 0.65) {
        return null;
    }
    $doi = trim((string)($item['DOI'] ?? ''));
    $venue = trim((string)($item['container-title'][0] ?? $item['publisher'] ?? ''));
    $year = (int)($item['published-print']['date-parts'][0][0]
        ?? $item['published-online']['date-parts'][0][0]
        ?? $item['issued']['date-parts'][0][0]
        ?? 0);
    return [
        'doi' => $doi,
        'url' => $doi !== '' ? ('https://doi.org/' . $doi) : (string)($item['URL'] ?? ''),
        'venue' => $venue,
        'year' => $year,
    ];
}

function rsaVerifyAiDiscoveredArticles(array $rawList, array $existingPapers, string $topic, bool $isFixture): array {
    $existingKeys = [];
    foreach ($existingPapers as $ep) {
        $k = rsaNormalizeTitleKey((string)($ep['title'] ?? ''));
        if ($k !== '') $existingKeys[$k] = true;
    }

    // If running in deterministic/offline mode without LLM suggestions, pull 3 distinct items from Crossref (or synthetic fixture)
    if ($rawList === []) {
        if ($isFixture) {
            return [[
                'title' => 'Standards for Reproducible Evaluation of Clinical Machine Learning Models',
                'authors' => ['E. Collins', 'D. Moons'],
                'year' => 2024,
                'venue' => 'BMJ / Crossref Reference',
                'doi' => '',
                'url' => 'https://scholar.google.com/scholar?q=' . rawurlencode('Standards for Reproducible Evaluation of Clinical Machine Learning Models'),
                'approachSampieri' => 'Cuantitativo',
                'whyRelevant' => 'Complementa la colección con criterios estandarizados de validación externa y reporte transparente.',
                'keyFinding' => 'Establece listas de verificación para calibración, muestreo y publicación de código reproducible.',
                'verified' => false,
                'verificationStatus' => 'Propuesto por IA · verificar en Scholar',
            ]];
        }
        $crRes = rsaHttpGet('https://api.crossref.org/works?query=' . rawurlencode($topic) . '&rows=4', ['Accept: application/json'], 5);
        if ($crRes['ok']) {
            $json = json_decode($crRes['body'], true);
            foreach ((array)($json['message']['items'] ?? []) as $it) {
                if (!is_array($it)) continue;
                $t = trim((string)($it['title'][0] ?? ''));
                $k = rsaNormalizeTitleKey($t);
                if ($t === '' || isset($existingKeys[$k])) continue;
                $existingKeys[$k] = true;
                $authors = [];
                foreach (array_slice((array)($it['author'] ?? []), 0, 4) as $a) {
                    $nm = trim(((string)($a['given'] ?? '')) . ' ' . ((string)($a['family'] ?? '')));
                    if ($nm !== '') $authors[] = $nm;
                }
                $doi = trim((string)($it['DOI'] ?? ''));
                $year = (int)($it['issued']['date-parts'][0][0] ?? 0);
                $rawList[] = [
                    'title' => $t,
                    'authors' => $authors,
                    'year' => $year,
                    'venue' => trim((string)($it['container-title'][0] ?? $it['publisher'] ?? 'Crossref')),
                    'doi' => $doi,
                    'url' => $doi !== '' ? ('https://doi.org/' . $doi) : '',
                    'approachSampieri' => 'Cuantitativo',
                    'whyRelevant' => 'Artículo complementario recuperado fuera de OpenAlex/arXiv mediante Crossref para ampliar la cobertura del tema.',
                    'keyFinding' => 'Registro científico verificado con DOI oficial; abrir fuente para auditar tablas, métodos y código.',
                    'verified' => $doi !== '',
                    'verificationStatus' => $doi !== '' ? 'Verificado en Crossref' : 'Registro Crossref',
                ];
                if (count($rawList) >= 3) break;
            }
            return $rawList;
        }
        return [];
    }

    $out = [];
    foreach (array_slice($rawList, 0, 5) as $item) {
        if (!is_array($item)) continue;
        $title = trim((string)($item['title'] ?? ''));
        if ($title === '') continue;
        $key = rsaNormalizeTitleKey($title);
        if (isset($existingKeys[$key])) continue;
        $existingKeys[$key] = true;

        $authors = array_values(array_filter(array_map('strval', (array)($item['authors'] ?? []))));
        $year = (int)($item['year'] ?? 0);
        $venue = trim((string)($item['venue'] ?? 'Fuente propuesta por IA'));
        $doi = trim((string)($item['doi'] ?? ''));
        $verified = false;
        $status = 'Propuesto por IA · verificar en Scholar';
        $url = 'https://scholar.google.com/scholar?q=' . rawurlencode($title);

        if (!$isFixture) {
            $cr = rsaLookupCrossrefByTitle($title);
            if ($cr !== null && $cr['doi'] !== '') {
                $doi = $cr['doi'];
                $url = $cr['url'];
                if ($cr['venue'] !== '') $venue = $cr['venue'];
                if ($cr['year'] > 0) $year = $cr['year'];
                $verified = true;
                $status = 'Verificado en Crossref';
            }
        }

        $out[] = [
            'title' => $title,
            'authors' => array_slice($authors, 0, 5),
            'year' => $year,
            'venue' => $venue,
            'doi' => $verified ? $doi : '',
            'url' => $url,
            'approachSampieri' => trim((string)($item['approachSampieri'] ?? 'Cuantitativo')),
            'whyRelevant' => trim((string)($item['whyRelevant'] ?? 'Seleccionado por la IA para complementar el estado del arte.')),
            'keyFinding' => trim((string)($item['keyFinding'] ?? '')),
            'verified' => $verified,
            'verificationStatus' => $status,
        ];
    }
    return $out;
}
