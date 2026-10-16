<?php
// Admin voice gate: signed stage-1/challenge tickets, lockout, audio conversion and the engine contract (engine stubbed here;
// the real Whisper + ECAPA engine is exercised by tests/security/test-admin-voice-engine.sh when its models are installed).
require dirname(__DIR__, 2) . '/admin-device.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
putenv('L8_AUTH_PEPPER=' . str_repeat('p', 40));
$ip = '38.196.115.73';

check(!adminVoiceRequired(), 'voice gate is off unless HASHCOD_ADMIN_VOICE=1');
putenv('HASHCOD_ADMIN_VOICE=1'); check(adminVoiceRequired(), 'voice gate on');

$stage = adminVoiceIssueStage($ip);
check($stage !== '' && adminVoiceStageValid($stage, $ip) !== null, 'stage-1 ticket valid for the same IP');
check(adminVoiceStageValid($stage, '38.196.115.74') === null, 'stage-1 ticket bound to IP');
check(adminVoiceStageValid($stage . 'x', $ip) === null, 'tampered stage-1 rejected');
check(adminVoiceStageValid('', $ip) === null && adminVoiceStageValid('a.b', $ip) === null, 'garbage stage-1 rejected');
[$enc] = explode('.', $stage); $forged = $enc . '.' . str_repeat('0', 64);
check(adminVoiceStageValid($forged, $ip) === null, 'forged signature rejected');
$expired = adminVoiceSign(['k'=>'stage1','ip'=>$ip,'cred'=>adminCredentialDigest(),'n'=>'x','exp'=>time()-1]);
check(adminVoiceStageValid($expired, $ip) === null, 'expired stage-1 rejected');
$wrongKind = adminVoiceSign(['k'=>'challenge','ip'=>$ip,'cred'=>adminCredentialDigest(),'n'=>'x','exp'=>time()+60]);
check(adminVoiceStageValid($wrongKind, $ip) === null, 'a challenge token cannot be used as stage-1');

$c = adminVoiceIssueChallenge($ip);
check(count(explode(' ', $c['phrase'])) === 5 && count(array_unique(explode(' ', $c['phrase']))) === 5, 'challenge is five distinct words');
$open = adminVoiceOpen($c['token'], 'challenge');
check($open !== null && $open['ip'] === $ip && $open['ph'] === $c['phrase'], 'challenge bound to the client IP and phrase');
check(adminVoiceOpen(adminVoiceSign(['k'=>'challenge','ip'=>$ip,'ph'=>'a','exp'=>time()-1]), 'challenge') === null, 'expired challenge rejected');
check(adminVoiceOpen($c['token'], 'stage1') === null, 'a stage-1 check refuses a challenge token');
$phrases = []; for ($i = 0; $i < 20; $i++) $phrases[adminVoicePhrase()] = 1;
check(count($phrases) > 15, 'challenge phrases are not repeated');

// lockout: 5 misses in 15 minutes
@mkdir(__DIR__ . '/../../data_storage/security', 0700, true);
$lockIp = '198.51.100.' . random_int(1, 250); adminVoiceRecord($lockIp, true);
for ($i = 0; $i < 4; $i++) adminVoiceRecord($lockIp, false);
check(!adminVoiceLocked($lockIp), 'four misses do not lock');
adminVoiceRecord($lockIp, false); check(adminVoiceLocked($lockIp), 'five misses lock voice entry');
adminVoiceRecord($lockIp, true); check(!adminVoiceLocked($lockIp), 'a success clears the counter');

// audio conversion: garbage is refused, real audio becomes a 16 kHz mono WAV
$junk = tempnam(sys_get_temp_dir(), 'hcj'); file_put_contents($junk, random_bytes(9000));
check(adminVoiceToWav($junk) === '', 'non-audio upload refused');
$src = tempnam(sys_get_temp_dir(), 'hcs') . '.webm';
exec('ffmpeg -y -loglevel error -f lavfi -i "sine=frequency=300:duration=3" -c:a libopus ' . escapeshellarg($src) . ' 2>&1', $o, $rc);
if ($rc === 0) { $wav = adminVoiceToWav($src); check($wav !== '' && filesize($wav) > 32000, 'webm/opus converted to wav'); @unlink($wav); } else echo "SKIP opus conversion (ffmpeg without libopus)\n";

// engine contract with a stub (no models needed)
$vp = base64_encode(str_repeat("\x01", 768));
putenv('HASHCOD_ADMIN_VOICEPRINT=' . $vp);
check(adminVoiceVoiceprint() === $vp, 'voiceprint read from the environment');
putenv('HASHCOD_ADMIN_VOICEPRINT=' . base64_encode('short')); check(adminVoiceVoiceprint() === '', 'wrong-size voiceprint ignored');
putenv('HASHCOD_ADMIN_VOICEPRINT=' . $vp);
$stub = tempnam(sys_get_temp_dir(), 'hcp'); chmod($stub, 0755);
$wavFile = tempnam(sys_get_temp_dir(), 'hcw');
foreach ([['{"ok":true,"phraseOk":true,"speakerOk":true}', true], ['{"ok":true,"phraseOk":true,"speakerOk":false}', false],
          ['{"ok":true,"phraseOk":false,"speakerOk":true}', false], ['{"ok":true}', false]] as [$json, $expect]) {
    file_put_contents($stub, "#!/bin/sh\ncat >/dev/null\necho '$json'\n");
    putenv('HASHCOD_VOICE_PYTHON=' . $stub);
    // the stub ignores its args, so the call shape is (python, script, "check", wav)
    $r = adminVoiceCheck($wavFile, 'a b c d');
    check($r !== null && $r['ok'] === $expect, 'engine verdict ' . $json);
}
file_put_contents($stub, "#!/bin/sh\nexit 3\n"); check(adminVoiceCheck($wavFile, 'x') === null, 'engine failure is not a pass');
putenv('HASHCOD_ADMIN_VOICEPRINT='); check(adminVoiceCheck($wavFile, 'x') === null, 'no voiceprint configured is not a pass');
@unlink($stub); @unlink($wavFile); @unlink($junk); @unlink($src);
// warm worker contract: reachable worker answers (fast path); no worker means null so the cold one-shot path is used
$sock = sys_get_temp_dir() . '/hcv-test-' . bin2hex(random_bytes(4)) . '.sock';
putenv('HASHCOD_VOICE_SOCKET=' . $sock);
check(adminVoiceCheckWarm('/tmp/x.wav', 'a b', $vp) === null, 'no worker -> null (cold path)');
$srv = tempnam(sys_get_temp_dir(), 'hcsrv');
file_put_contents($srv, "import socket,sys,json\ns=socket.socket(socket.AF_UNIX);s.bind(sys.argv[1]);s.listen(1)\nc,_=s.accept();raw=c.recv(65536)\nreq=json.loads(raw)\nc.sendall((json.dumps({'ok':True,'phraseOk':req['phrase']=='a b','speakerOk':True})+'\\n').encode())\n");
$p = proc_open(['python3', $srv, $sock], [0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']], $pp);
for ($i = 0; $i < 50 && !file_exists($sock); $i++) usleep(100000);
$warm = adminVoiceCheckWarm('/tmp/x.wav', 'a b', $vp);
check($warm !== null && $warm['phraseOk'] === true && $warm['speakerOk'] === true, 'warm worker verdict is used');
proc_terminate($p); proc_close($p); @unlink($srv); @unlink($sock);
putenv('HASHCOD_VOICE_SOCKET');

// The voice routes are entrance proofs: they must be reachable before a platform period exists (the gate that said "Inicia la sesión desde Entrar Gratis").
$router = (string)file_get_contents(dirname(__DIR__, 2) . '/router.php');
check(str_contains($router, "'/api/admin-device/voice-challenge', '/api/admin-device/voice-verify', '/api/admin-device/voice-ready'"), 'voice routes exempt from the platform-period gate');
check(adminVoiceReady() === false, 'no worker -> not ready');
echo "PASS: $count checks\n";
