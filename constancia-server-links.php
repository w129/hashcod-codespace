<?php
declare(strict_types=1);
/**
 * Mode B of tokenized projects (docs/PROYECTOS-TOKENIZADOS-ALOJADOS.md, step 6): the owner links one of their «Mis
 * servidores» (https://s<n>.<domain>, Cloudflare Tunnel) to one of their vigente constancias, for projects that need a
 * backend, cookies or storage. The platform cannot prove that what that server runs is the registered work, so the
 * verification page says it as it is: «servidor declarado por el titular». Only mode A guarantees file-by-file identity.
 *
 * One server per constancia and one constancia per server, both owned by the same account. The link is shown publicly
 * only while the constancia is vigente and the server still exists, is active, within the plan and public.
 */
require_once __DIR__ . '/constancia-lib.php';

function constanciaServerSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS constancia_servers (number TEXT PRIMARY KEY, node_id TEXT NOT NULL UNIQUE, owner_uid TEXT NOT NULL, created_at BIGINT NOT NULL)');
    $done[spl_object_id($pdo)] = true;
}

function constanciaServerLinkGet(PDO $pdo, string $number): ?array {
    constanciaServerSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM constancia_servers WHERE number = ?');
    $st->execute([$number]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/** @return array<string,string> constancia number => server id, for this account */
function constanciaServerLinks(PDO $pdo, string $uid): array {
    constanciaServerSchema($pdo);
    $st = $pdo->prepare('SELECT number, node_id FROM constancia_servers WHERE owner_uid = ?');
    $st->execute([$uid]);
    return array_column($st->fetchAll(PDO::FETCH_ASSOC), 'node_id', 'number');
}

/** The account's view of one of its servers, for choosing which to link. */
function constanciaServerOwnerView(array $node): array {
    $view = hnodesView($node);
    return ['id' => $view['id'], 'number' => $view['number'], 'name' => $view['name'], 'online' => $view['online'], 'status' => $view['status'],
        'address' => $view['address'], 'public' => $view['plan']['effectiveVisibility'] === 'public' && !$view['plan']['overPlan']];
}

/** Links one of the account's servers to one of its vigente constancias. Throws InvalidArgumentException (Spanish). */
function constanciaServerLink(PDO $pdo, string $uid, array $row, string $nodeId): array {
    require_once __DIR__ . '/hashcod-nodes-lib.php';
    constanciaServerSchema($pdo);
    if ($row['status'] !== 'vigente') throw new InvalidArgumentException('La constancia está revocada: no se le puede vincular un servidor.');
    $node = hnodesValidId($nodeId) ? hnodesGet('node:' . $nodeId) : null;
    if (!$node || !hash_equals((string)$node['owner_uid'], $uid)) throw new InvalidArgumentException('Ese servidor no existe en tu cuenta.');
    if ($node['status'] === 'suspended') throw new InvalidArgumentException('El administrador suspendió ese servidor.');
    $st = $pdo->prepare('SELECT number FROM constancia_servers WHERE node_id = ? AND number <> ?');
    $st->execute([$nodeId, $row['number']]);
    if ($other = $st->fetchColumn()) throw new InvalidArgumentException("Ese servidor ya está vinculado a la constancia $other. Desvincúlalo allí primero.");
    $pdo->prepare('DELETE FROM constancia_servers WHERE number = ?')->execute([$row['number']]);
    $pdo->prepare('INSERT INTO constancia_servers (number, node_id, owner_uid, created_at) VALUES (?, ?, ?, ?)')->execute([$row['number'], $nodeId, $uid, time()]);
    return constanciaServerOwnerView($node);
}

function constanciaServerUnlink(PDO $pdo, string $uid, string $number): bool {
    constanciaServerSchema($pdo);
    $st = $pdo->prepare('DELETE FROM constancia_servers WHERE number = ? AND owner_uid = ?');
    $st->execute([$number, $uid]);
    return $st->rowCount() > 0;
}

/**
 * The public face of the link for the verification page: only for a vigente constancia whose linked server still
 * exists, belongs to the same account, is active, within the plan, public, and has its https address.
 */
function constanciaServerPublic(PDO $pdo, string $number, string $status): ?array {
    if ($status !== 'vigente') return null;
    try {
        $link = constanciaServerLinkGet($pdo, $number);
        if (!$link) return null;
        require_once __DIR__ . '/hashcod-nodes-lib.php';
        $node = hnodesGet('node:' . $link['node_id']);
        if (!$node || !hash_equals((string)$node['owner_uid'], (string)$link['owner_uid']) || $node['status'] !== 'active' || !hncfReady()) return null;
        $plan = hnodesPlanFor($node);
        if ($plan['overPlan'] || $plan['effectiveVisibility'] !== 'public') return null;
        // online: the same rule as hnodesView(), read directly (no per-request scan of every server)
        $seen = (int)(hnodesGet('seen:' . $node['id'])['at'] ?? 0);
        return ['url' => 'https://' . hncfHostname($node), 'online' => $seen > time() - HNODES_ONLINE_SECONDS, 'declared' => true];
    } catch (Throwable $e) { return null; }   // the verification page never fails because of a server link
}
