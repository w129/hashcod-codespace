<?php
/**
 * Hashcod mini neural network: 9 nodes, 16 edges, 8 regions ("integrals").
 *
 * The graph is planar (config/neural-topology.json, the drawing's own coordinates); its 8 inner faces are the 8 regions. A region's value is a
 * line integral (trapezoid rule) of the weighted node values along its boundary, with each edge weighted by its length:
 *     z_k = sum over boundary edges (a,b)  of  1/2 (w_a x_a + w_b x_b) * L_ab        s_k = tanh(z_k)
 *     p   = sigmoid(b + sum_k v_k s_k)                                              (probability that a session ends cleanly)
 * Parameters: 9 node weights w, 8 region weights v, 1 bias b. It learns online (one SGD step per finished session) from what happens on the platform.
 *
 * Nodes (inputs in [0,1]): N0 repo activity (GitHub pushes, last 24 h) - N1 platform period active - N2 period length - N3 editor activity -
 * N4 code runs - N5 recency of the last deploy - N6 console errors - N7 latency (page TTFB) - N8 "Cierre" is the OUTPUT readout (its input is 0).
 *
 * Trust: everything the browser reports is untrusted. The net only drives dashboards; it is never an input to any security decision (the
 * entry gate does not read it). Poisoning is limited by rate limits, clamped features, labels only for sessions the server already knows, a
 * small learning rate and clipped parameters.
 */
require_once __DIR__ . '/shared-kv.php';

const NEURAL_N = 9;
const NEURAL_R = 8;
const NEURAL_LR = 0.6;   // initial learning rate; it decays with the number of steps (see neuralLr)
const NEURAL_CLIP = 5.0;

function neuralEnabled(): bool { return strtolower((string)getenv('L8_NEURAL')) !== 'off'; }

function neuralTopology(?string $file = null): array {
    static $cache = [];
    $file = $file ?? __DIR__ . '/config/neural-topology.json';
    if (isset($cache[$file])) return $cache[$file];
    $t = json_decode((string)@file_get_contents($file), true);
    if (!is_array($t) || count($t['nodes'] ?? []) !== NEURAL_N || count($t['regions'] ?? []) !== NEURAL_R) throw new RuntimeException('neural_topology_invalid');
    $pos = []; foreach ($t['nodes'] as $n) $pos[$n['id']] = [(float)$n['x'], (float)$n['y']];
    foreach ($t['regions'] as &$r) {   // boundary edges with their length (viewBox units / 100)
        $r['edges'] = []; $c = $r['cycle'];
        for ($i = 0, $m = count($c); $i < $m; $i++) { [$a, $b] = [$c[$i], $c[($i + 1) % $m]]; $r['edges'][] = [$a, $b, hypot($pos[$a][0] - $pos[$b][0], $pos[$a][1] - $pos[$b][1])]; }
        $per = array_sum(array_column($r['edges'], 2)); foreach ($r['edges'] as &$e) $e[2] /= $per; unset($e);   // edge weight = share of the perimeter: the integral is the mean value along the boundary
    } unset($r);
    return $cache[$file] = $t;
}

function neuralDefaultState(): array {
    return ['version' => 1, 'w' => array_fill(0, NEURAL_N, 1.0), 'v' => array_fill(0, NEURAL_R, 0.1), 'b' => 0.0, 'steps' => 0, 'clean' => 0, 'dropped' => 0,
        'loss_ema' => null, 'x_ema' => array_fill(0, NEURAL_N, 0.0), 'x_n' => 0, 'updated_at' => null];
}

function neuralValidState($s): bool {
    if (!is_array($s) || !is_array($s['w'] ?? null) || count($s['w']) !== NEURAL_N || !is_array($s['v'] ?? null) || count($s['v']) !== NEURAL_R || !is_array($s['x_ema'] ?? null) || count($s['x_ema']) !== NEURAL_N) return false;
    foreach (array_merge($s['w'], $s['v'], $s['x_ema'], [$s['b'] ?? null]) as $x) if ((!is_int($x) && !is_float($x)) || !is_finite((float)$x) || abs($x) > 1e3) return false;
    return true;
}

function neuralSigmoid(float $z): float { return $z >= 0 ? 1.0 / (1.0 + exp(-$z)) : exp($z) / (1.0 + exp($z)); }
function neuralClamp01(float $v): float { return is_finite($v) ? max(0.0, min(1.0, $v)) : 0.0; }
function neuralLn01(float $v, float $cap): float { return neuralClamp01(log(1 + max(0.0, $v)) / log(1 + $cap)); }

/**
 * Feature vector from a session pulse and the global context. Every value is clamped to [0,1] whatever the client sent.
 * @param array $in  acciones, ejecuciones, errores, latencia_ms (client-reported counters) + server-derived periodo_activo (bool), periodo_dias (int)
 * @param array $ctx pushes_24h (int), minutos_desde_deploy (float|null)
 */
function neuralFeatures(array $in, array $ctx): array {
    $minDeploy = $ctx['minutos_desde_deploy'] ?? null;
    return [
        neuralLn01((float)($ctx['pushes_24h'] ?? 0), 20),                                   // N0
        !empty($in['periodo_activo']) ? 1.0 : 0.0,                                          // N1
        neuralClamp01(((float)($in['periodo_dias'] ?? 0)) / 60.0),                          // N2
        neuralLn01((float)($in['acciones'] ?? 0), 2000),                                    // N3
        neuralLn01((float)($in['ejecuciones'] ?? 0), 50),                                   // N4
        $minDeploy === null ? 0.0 : neuralClamp01(exp(-max(0.0, (float)$minDeploy) / 60.0)), // N5
        neuralLn01((float)($in['errores'] ?? 0), 50),                                       // N6
        neuralClamp01(((float)($in['latencia_ms'] ?? 0)) / 5000.0),                         // N7
        0.0,                                                                                // N8 = output
    ];
}

/** @return array{z:float[],s:float[],logit:float,p:float} */
function neuralForward(array $st, array $x, ?array $topo = null): array {
    $topo = $topo ?? neuralTopology(); $z = []; $s = []; $logit = (float)$st['b'];
    foreach ($topo['regions'] as $k => $r) {
        $zk = 0.0; foreach ($r['edges'] as [$a, $b, $L]) $zk += 0.5 * ($st['w'][$a] * $x[$a] + $st['w'][$b] * $x[$b]) * $L;
        $z[$k] = $zk; $s[$k] = tanh($zk); $logit += $st['v'][$k] * $s[$k];
    }
    return ['z' => $z, 's' => $s, 'logit' => $logit, 'p' => neuralSigmoid($logit)];
}

/** Learning rate for the next step: starts at NEURAL_LR and decays as 1/sqrt(1 + steps/50), floor 0.005 (stable with noisy, untrusted labels). */
function neuralLr(int $steps): float { return max(0.005, NEURAL_LR / sqrt(1.0 + $steps / 50.0)); }

/** One SGD step on (x, y in {0,1}) with analytic gradients; mutates $st and returns the sample's BCE loss. */
function neuralStep(array &$st, array $x, float $y, ?array $topo = null, float $lr = NEURAL_LR): float {
    $topo = $topo ?? neuralTopology(); $f = neuralForward($st, $x, $topo); $dz0 = $f['p'] - $y;
    $dw = array_fill(0, NEURAL_N, 0.0); $dv = [];
    foreach ($topo['regions'] as $k => $r) {
        $dv[$k] = $dz0 * $f['s'][$k];
        $dzk = $dz0 * $st['v'][$k] * (1 - $f['s'][$k] ** 2);
        foreach ($r['edges'] as [$a, $b, $L]) { $dw[$a] += $dzk * 0.5 * $x[$a] * $L; $dw[$b] += $dzk * 0.5 * $x[$b] * $L; }
    }
    $clip = fn($v) => max(-NEURAL_CLIP, min(NEURAL_CLIP, $v));
    foreach ($dw as $i => $g) $st['w'][$i] = $clip($st['w'][$i] - $lr * $g);
    foreach ($dv as $k => $g) $st['v'][$k] = $clip($st['v'][$k] - $lr * $g);
    $st['b'] = $clip($st['b'] - $lr * $dz0);
    $st['steps']++; $y > 0.5 ? $st['clean']++ : $st['dropped']++;
    $pp = min(1 - 1e-9, max(1e-9, $f['p'])); $loss = -($y * log($pp) + (1 - $y) * log(1 - $pp));
    $st['loss_ema'] = $st['loss_ema'] === null ? $loss : 0.95 * $st['loss_ema'] + 0.05 * $loss;
    $st['updated_at'] = gmdate('c');
    return $loss;
}

/* ------------------------------------------------------------------ storage (shared PostgreSQL store, or local files) ------------------------------------------------------------------ */

function neuralDir(): string { $d = (string)getenv('L8_NEURAL_DIR') ?: __DIR__ . '/data_storage/neural'; if (!is_dir($d)) @mkdir($d, 0700, true); return $d; }

/** Atomic read-modify-write of a JSON document: row lock in the shared store, flock on a file otherwise. $fn(?array): array|null (null = leave unchanged). Returns the new value. */
function neuralUpdate(string $ns, string $key, callable $fn, int $ttl = 0): ?array {
    if (sharedKvEnabled()) {
        $out = null;
        try {
            sharedKvUpdate($ns, $key, function (?string $cur) use ($fn, &$out) { $d = $cur === null ? null : json_decode($cur, true); $new = $fn(is_array($d) ? $d : null); if ($new === null) { $out = $d; return ['keep']; } $out = $new; return ['write', json_encode($new, JSON_UNESCAPED_UNICODE)]; }, true, $ttl);
        } catch (Throwable $e) { error_log('neural update: ' . $e->getMessage()); return null; }
        return $out;
    }
    $path = neuralDir() . '/' . preg_replace('/[^A-Za-z0-9_-]/', '', $ns . '-' . $key) . '.json';
    $fp = @fopen($path, 'c+'); if (!$fp) return null;
    try {
        if (!flock($fp, LOCK_EX)) return null;
        $raw = stream_get_contents($fp); $d = $raw === '' || $raw === false ? null : json_decode($raw, true);
        $new = $fn(is_array($d) ? $d : null); if ($new === null) return is_array($d) ? $d : null;
        ftruncate($fp, 0); rewind($fp); fwrite($fp, json_encode($new, JSON_UNESCAPED_UNICODE)); fflush($fp); @chmod($path, 0600);
        return $new;
    } finally { @flock($fp, LOCK_UN); fclose($fp); }
}

function neuralRead(string $ns, string $key): ?array {
    if (sharedKvEnabled()) { try { $r = sharedKvGet($ns, $key); $d = $r === null ? null : json_decode($r, true); return is_array($d) ? $d : null; } catch (Throwable $e) { return null; } }
    $path = neuralDir() . '/' . preg_replace('/[^A-Za-z0-9_-]/', '', $ns . '-' . $key) . '.json';
    $d = is_readable($path) ? json_decode((string)@file_get_contents($path), true) : null; return is_array($d) ? $d : null;
}

function neuralLoadState(): array { $s = neuralRead('neural', 'model'); return neuralValidState($s) ? $s : neuralDefaultState(); }

/* ------------------------------------------------------------------ learning from platform activity ------------------------------------------------------------------ */

/** GitHub activity (pushes to main / merged PRs) -> the global context features N0 and N5. */
function neuralNoteRepoEvent(int $ts): array {
    return neuralUpdate('neural', 'ctx', function (?array $c) use ($ts) {
        $c = $c ?? ['pushes' => [], 'last_push' => 0];
        $c['pushes'] = array_values(array_filter(array_merge($c['pushes'], [$ts]), fn($t) => $t > $ts - 86400)); $c['pushes'] = array_slice($c['pushes'], -200);
        $c['last_push'] = max((int)$c['last_push'], $ts); return $c;
    }) ?? ['pushes' => [], 'last_push' => 0];
}

function neuralContext(?int $now = null): array {
    $now = $now ?? time(); $c = neuralRead('neural', 'ctx') ?? ['pushes' => [], 'last_push' => 0];
    return ['pushes_24h' => count(array_filter($c['pushes'] ?? [], fn($t) => $t > $now - 86400)), 'minutos_desde_deploy' => ($c['last_push'] ?? 0) > 0 ? max(0.0, ($now - (int)$c['last_push']) / 60.0) : null];
}

/**
 * Session pulses. 'hb' = heartbeat (the server keeps the latest counters), 'bye' = the page closed normally -> train with label 1.
 * 'prev' = a session the browser says never closed: the server checks it knows it and, if still open, trains with label 0 (a dropped session).
 * A session trains at most once. Returns the training result or null.
 */
function neuralPulse(string $sid, string $kind, array $in, ?int $now = null): ?array {
    $now = $now ?? time();
    if (!preg_match('/^[a-f0-9]{16,32}$/', $sid) || !in_array($kind, ['hb', 'bye'], true)) return null;
    $in = ['acciones' => (int)min(1e6, max(0, $in['acciones'] ?? 0)), 'ejecuciones' => (int)min(1e5, max(0, $in['ejecuciones'] ?? 0)), 'errores' => (int)min(1e5, max(0, $in['errores'] ?? 0)),
        'latencia_ms' => (int)min(60000, max(0, $in['latencia_ms'] ?? 0)), 'periodo_activo' => !empty($in['periodo_activo']), 'periodo_dias' => (int)min(60, max(0, $in['periodo_dias'] ?? 0))];
    $sess = neuralUpdate('neural-sess', $sid, function (?array $s) use ($in, $kind, $now) {
        if ($s !== null && !empty($s['closed'])) return null;                       // already trained: ignore
        return ['in' => $in, 'first' => $s['first'] ?? $now, 'last' => $now, 'closed' => $kind === 'bye', 'pending_train' => $kind === 'bye'];
    }, 86400);
    return ($kind === 'bye' && $sess && !empty($sess['pending_train'])) ? neuralFinalize($sid, 1.0, $now) : null;
}

/** Trains once on a session the server knows. $y = 1 clean close, 0 dropped. */
function neuralFinalize(string $sid, float $y, ?int $now = null): ?array {
    $now = $now ?? time(); $taken = null;
    neuralUpdate('neural-sess', $sid, function (?array $s) use (&$taken) {
        if ($s === null || empty($s['pending_train'])) return null;
        $taken = $s['in']; $s['pending_train'] = false; $s['closed'] = true; return $s;
    }, 86400);
    if ($taken === null) return null;
    $x = neuralFeatures($taken, neuralContext($now)); $loss = null; $pred = null;
    neuralUpdate('neural', 'model', function (?array $st) use ($x, $y, &$loss, &$pred) {
        $st = neuralValidState($st) ? $st : neuralDefaultState(); $pred = neuralForward($st, $x)['p']; $loss = neuralStep($st, $x, $y, null, neuralLr((int)$st['steps']));
        $st['x_n']++; $a = 1.0 / min($st['x_n'], 50); foreach ($x as $i => $v) $st['x_ema'][$i] = (1 - $a) * $st['x_ema'][$i] + $a * $v;   // running mean of what sessions look like
        return $st;
    });
    return ['loss' => $loss, 'p_before' => $pred, 'y' => $y];
}

/** A session that never closed (reported by the browser on its next visit): label 0, only if the server saw it and it is still open. */
function neuralDropped(string $prevSid, ?int $now = null): ?array {
    if (!preg_match('/^[a-f0-9]{16,32}$/', $prevSid)) return null;
    $s = neuralRead('neural-sess', $prevSid); if ($s === null || !empty($s['closed'])) return null;
    neuralUpdate('neural-sess', $prevSid, function (?array $s) { if ($s === null || !empty($s['closed'])) return null; $s['pending_train'] = true; return $s; }, 86400);
    return neuralFinalize($prevSid, 0.0, $now);
}

/** What the dashboard shows: weights, the current evaluation on the typical recent session (+ live context), and counters. */
function neuralStatus(): array {
    $st = neuralLoadState(); $topo = neuralTopology(); $ctx = neuralContext();
    $x = $st['x_ema']; $x[0] = neuralLn01($ctx['pushes_24h'], 20); $x[5] = $ctx['minutos_desde_deploy'] === null ? 0.0 : neuralClamp01(exp(-$ctx['minutos_desde_deploy'] / 60.0));
    $f = neuralForward($st, $x, $topo); $desglose = [];
    foreach ($topo['regions'] as $k => $r) $desglose[$r['key']] = ['integral_cruda' => round($f['z'][$k], 4), 'salida_activada' => round($f['s'][$k], 4), 'peso' => round($st['v'][$k], 4)];
    return ['pasos_entrenados' => $st['steps'], 'sesiones' => ['limpias' => $st['clean'], 'caidas' => $st['dropped']], 'perdida_media' => $st['loss_ema'] === null ? null : round($st['loss_ema'], 4),
        'pesos_nodos' => array_map(fn($w) => round($w, 4), $st['w']), 'sesgo' => round($st['b'], 4), 'entrada_tipica' => array_map(fn($v) => round($v, 4), $x),
        'contexto' => ['pushes_24h' => $ctx['pushes_24h'], 'minutos_desde_deploy' => $ctx['minutos_desde_deploy'] === null ? null : round($ctx['minutos_desde_deploy'], 1)],
        'evaluacion_actual' => ['prediccion_global' => round($f['p'], 4), 'desglose_secuencia_grupos' => $desglose], 'actualizado' => $st['updated_at']];
}

/** GitHub-style signature check (HMAC-SHA256 of the raw body) + freshness. */
function neuralVerifyWebhook(string $body, string $signatureHeader, string $secret, int $timestamp, ?int $now = null): bool {
    $now = $now ?? time();
    if ($secret === '' || abs($now - $timestamp) > 600) return false;
    if (!preg_match('/^sha256=([a-f0-9]{64})$/', $signatureHeader, $m)) return false;
    return hash_equals(hash_hmac('sha256', $timestamp . '.' . $body, $secret), $m[1]);
}
