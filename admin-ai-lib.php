<?php
declare(strict_types=1);

// Administrator decisions on AI access requests (Negocio > Solicitudes de IA). Approving gives Pro to the account that has the request's e-mail.

require_once __DIR__ . '/ai-access-lib.php';
require_once __DIR__ . '/admin-pro-lib.php';

function adminAiFind(string $id): ?array {
    foreach (aiAccessAll() as $r) if (($r['id'] ?? '') === $id) return $r;
    return null;
}

/** The account with this e-mail, or null (also when the account service cannot be read: [null, false]). */
function adminAiAccountByEmail(string $email): array {
    $fetched = adminStatsFetchUsers();
    if ($fetched === null) return [null, false];
    foreach ($fetched[0] as $u) {
        if (is_array($u) && empty($u['deleted_at']) && adminAccountsValidId($u['id'] ?? null) && strtolower(trim((string)($u['email'] ?? ''))) === $email) return [$u, true];
    }
    return [null, true];
}

function adminAiDecide(string $id, string $decision, $plan, $days, $note): array {
    if (!in_array($decision, ['approve', 'reject'], true)) return ['ok' => false, 'status' => 400, 'error' => 'Decisión no válida.'];
    $request = adminAiFind($id);
    if ($request === null) return ['ok' => false, 'status' => 404, 'error' => 'La solicitud ya no existe.'];
    if (($request['status'] ?? '') !== 'pending') return ['ok' => false, 'status' => 409, 'error' => 'Esta solicitud ya fue resuelta.'];
    $note = aiAccessClean($note, 200);
    if ($decision === 'reject') {
        if (!aiAccessMark($id, 'rejected', $note, time())) return ['ok' => false, 'status' => 409, 'error' => 'Esta solicitud ya fue resuelta.'];
        adminAccountsAudit('ai-reject', $id, (string)$request['email']);
        return ['ok' => true, 'status' => 200];
    }
    $plan = $plan === null || $plan === '' ? ($request['plan'] ?? 'monthly') : $plan;
    if (accountProDays($plan, $days) === null) return ['ok' => false, 'status' => 400, 'error' => 'Plan no válido.'];
    [$account, $readable] = adminAiAccountByEmail((string)$request['email']);
    if (!$readable) return ['ok' => false, 'status' => 503, 'error' => 'No se pudieron leer las cuentas. Inténtalo de nuevo.'];
    if ($account === null) return ['ok' => false, 'status' => 409, 'error' => 'Todavía no existe una cuenta con ese correo: la IA debe crearla primero en «Crear cuenta».'];
    $granted = adminProGrant((string)$account['id'], (string)$account['email'], $plan, $days);
    if (!$granted['ok']) return $granted;
    aiAccessMark($id, 'approved', '', time());
    adminAccountsAudit('ai-approve', $id, (string)$request['email']);
    return ['ok' => true, 'status' => 200, 'pro' => $granted['pro']];
}
