<?php
// Clone hardening: no path escape via "..", no SSRF through generic git URLs.
require dirname(__DIR__, 2) . '/security.php';
$n = 0;
function check($v, $name) { global $n; if (!$v) throw new RuntimeException('FAIL: ' . $name); $n++; }
$pub = fn($h) => ['93.184.216.34'];
$priv = fn($h) => ['10.0.0.5'];
$mixed = fn($h) => ['93.184.216.34', '169.254.169.254'];
$none = fn($h) => [];

foreach (['x/..', '../x', '..', './..', 'a/.', '...//x', 'https://github.com/x/..', 'git@github.com:x/..'] as $bad) {
    check(empty(securityValidateRepoSlug($bad)['ok']), "slug rejected: $bad");
}
foreach (['owner/repo', 'a.b/c-d_e', 'https://github.com/owner/repo.git', 'git@github.com:owner/repo'] as $good) {
    check(!empty(securityValidateRepoSlug($good)['ok']), "slug accepted: $good");
}
check(securityRepoSegmentOk('repo.js') && !securityRepoSegmentOk('..') && !securityRepoSegmentOk('.') && !securityRepoSegmentOk(''), 'segment rules');

check(securityGitRemoteAllowed('https://gitlab.example/a/b.git', $pub), 'public https host allowed');
foreach ([
    'git://gitlab.example/a/b.git', 'http://gitlab.example/a/b.git', 'ssh://gitlab.example/a/b.git', 'file:///etc/passwd',
    'ext::sh -c id', 'https://127.0.0.1/a.git', 'https://[::1]/a.git', 'https://localhost/a.git', 'https://x.internal/a.git',
    'https://user:pw@gitlab.example/a.git', 'https://gitlab.example:8443/a.git', 'https://gitlab.example/a.git?x=1', 'https://gitlab.example/a b.git',
] as $u) check(!securityGitRemoteAllowed($u, $pub), "blocked: $u");
check(!securityGitRemoteAllowed('https://gitlab.example/a/b.git', $priv), 'host resolving to private IP blocked');
check(!securityGitRemoteAllowed('https://gitlab.example/a/b.git', $mixed), 'any private IP in the answer blocks');
check(!securityGitRemoteAllowed('https://nx.example/a/b.git', $none), 'unresolvable host blocked');
check(empty(securityValidateRepoSlug('http://127.0.0.1/a.git')['ok']) && empty(securityValidateRepoSlug('git://gitlab.example/a.git')['ok']), 'validator rejects internal/git://');
echo "git remote guard: $n checks OK\n";
