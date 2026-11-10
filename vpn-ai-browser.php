<?php
declare(strict_types=1);
/**
 * A time-bounded VPN/proxy policy exception for administrator-approved AI browser egress IPs.
 * This establishes network eligibility only, never agent identity or account authorization.
 * No request headers, user agents, query strings or cookies can grant this exception.
 */
function vpnGateAiBrowserAllowed(string $ip, string $configuration, int $now): bool {
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)
        || $configuration === '' || strlen($configuration) > 32768) return false;
    try { $rules = json_decode($configuration, true, 8, JSON_THROW_ON_ERROR); }
    catch (JsonException $e) { return false; }
    if (!is_array($rules) || !array_is_list($rules) || count($rules) > 32) return false;
    $packed = inet_pton($ip);
    foreach ($rules as $rule) {
        if (!is_array($rule) || array_is_list($rule)
            || array_diff(array_keys($rule), ['provider', 'expiresAt', 'ips'])
            || !isset($rule['provider'], $rule['expiresAt'], $rule['ips'])
            || !is_string($rule['provider']) || !preg_match('/^[a-z][a-z0-9-]{0,47}$/D', $rule['provider'])
            || !is_int($rule['expiresAt']) || $rule['expiresAt'] <= $now
            || $rule['expiresAt'] - $now > 30 * 86400
            || !is_array($rule['ips']) || !array_is_list($rule['ips'])
            || !$rule['ips'] || count($rule['ips']) > 64) continue;
        $valid = true; $matches = false;
        foreach ($rule['ips'] as $approvedIp) {
            if (!is_string($approvedIp)
                || !filter_var($approvedIp, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                $valid = false; break;
            }
            if (inet_pton($approvedIp) === $packed) $matches = true;
        }
        if ($valid && $matches) return true;
    }
    return false;
}

/** Tor remains blocked even on an otherwise approved provider network. */
function vpnGateAiBrowserExceptionApplies(string $ip, array $verdict): bool {
    return !empty($verdict['blocked'])
        && in_array($verdict['kind'] ?? null, ['vpn', 'proxy'], true)
        && vpnGateAiBrowserAllowed($ip, vpnGateEnv('HASHCOD_AI_BROWSER_EGRESS_ALLOW'), time());
}
