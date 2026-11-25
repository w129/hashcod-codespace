<?php
declare(strict_types=1);

/** Separate, consent-based asset registry and economic observation journal. No file bytes or access codes. */
const HM_ASSETS_NS = 'market-assets-v1';
const HM_ASSETS_KEY = 'registry';
const HM_OWNER_NS = 'market-tokenization-owner';

function hmAssetOwnerRemember(string $request, string $uid, string $file): void {
    if (!preg_match('/^[a-f0-9-]{36}$/D', $request) || $uid === '' || !preg_match('/^fv_[A-Za-z0-9_-]{8,64}$/D', $file)) return;
    if (sharedKvEnabled()) sharedKvInsertOnce(HM_OWNER_NS, $request, json_encode(['uid'=>$uid,'file'=>$file], JSON_THROW_ON_ERROR));
}
function hmAssetState(): array {
    hashcodMarketRequireWritable();
    $data = hashcodMarketDecode(sharedKvGet(HM_ASSETS_NS, HM_ASSETS_KEY));
    return $data + ['assets'=>[], 'events'=>[]];
}
function hmAssetWrite(callable $fn): mixed {
    hashcodMarketRequireWritable();
    $out = null;
    sharedKvUpdate(HM_ASSETS_NS, HM_ASSETS_KEY, static function (?string $current) use ($fn, &$out): array {
        $state = hashcodMarketDecode($current) + ['assets'=>[], 'events'=>[]];
        $out = $fn($state);
        return ['write',json_encode($state, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION)];
    }, true);
    return $out;
}
function hmAssetId(mixed $id): string {
    if (!is_string($id) || !preg_match('/^ma_[a-f0-9]{32}$/D',$id)) throw new HashcodMarketInputError('Activo inválido.',422);
    return $id;
}
function hmAssetCertificateValid(array $asset): bool {
    $number = $asset['constancia'] ?? '';
    if (!is_string($number) || !preg_match('/^HC-\d{4}-\d{6}$/D',$number)) return false;
    require_once __DIR__.'/constancia-lib.php';
    $query = constanciaDb()->prepare('SELECT status FROM constancias WHERE number = ?');
    $query->execute([$number]);
    return $query->fetchColumn() === 'vigente';
}
function hmAssetPublic(array $asset): array {
    return ['id'=>$asset['id'],'name'=>$asset['name'],'constancia'=>$asset['constancia'],'active'=>($asset['active'] ?? false) === true && hmAssetCertificateValid($asset)];
}
function hmAssetCatalog(): array {
    return array_values(array_filter(array_map('hmAssetPublic',hmAssetState()['assets']),static fn(array $a):bool=>$a['active']));
}
function hmAssetSession(): array {
    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil']) || !is_string($session['uid'] ?? null)) throw new HashcodMarketInputError('Inicia sesión con tu cuenta personal.',401);
    return $session;
}
function hmAssetMine(): array {
    $session = hmAssetSession();
    // Existing signed period and account verified when the tokenization request was submitted.
    if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY',true);
    require_once __DIR__.'/hashcod-shared-cloud.php';
    require_once __DIR__.'/platform-period-lib.php';
    platformPeriodGuard();
    $response = hcsCall('tokenization.mine',['token'=>(string)(platformPeriodData()['token'] ?? '')]);
    $data = json_decode($response['raw'],true);
    if (empty($data['ok'])) throw new HashcodMarketInputError('No se pudieron consultar tus solicitudes de Files.',503);
    $registry = hmAssetState()['assets'];
    $items = [];
    foreach ($data['requests'] ?? [] as $row) {
        $request = $row['id'] ?? '';
        if (!is_string($request) || !preg_match('/^[a-f0-9-]{36}$/D',$request)) continue;
        $owner = hashcodMarketDecode(sharedKvGet(HM_OWNER_NS,$request));
        if (($owner['uid'] ?? '') !== $session['uid']) continue;
        $linked = null;
        foreach ($registry as $asset) if (($asset['request'] ?? '') === $request && ($asset['owner'] ?? '') === $session['uid']) $linked = hmAssetPublic($asset);
        $number = $row['constanciaNumber'] ?? '';
        $eligible = in_array($row['status'] ?? '',['completed','certified'],true) && hmAssetCertificateValid(['constancia'=>$number]);
        $items[] = ['request'=>$request,'name'=>(string)($row['name'] ?? 'Activo'),'eligible'=>$eligible,'asset'=>$linked];
    }
    return $items;
}
function hmAssetConsent(array $body): array {
    $session = hmAssetSession();
    $request = $body['request'] ?? '';
    if (!is_string($request) || !preg_match('/^[a-f0-9-]{36}$/D',$request) || ($body['consent'] ?? false) !== true) throw new HashcodMarketInputError('Confirma la autorización y los derechos del activo.',422);
    $name = trim(is_string($body['name'] ?? null) ? $body['name'] : '');
    if (strlen($name)>320 || !preg_match('/^[^\p{C}]{1,80}$/uD',$name)) throw new HashcodMarketInputError('Nombre público inválido.',422);
    $found = null;
    foreach (hmAssetMine() as $item) if ($item['request'] === $request && $item['eligible']) $found = $item;
    if (!$found) throw new HashcodMarketInputError('La solicitud no está autorizada o no tiene constancia vigente.',403);
    // Re-read the existing tokenization service; no certificate number is trusted from the client.
    $response = hcsCall('tokenization.mine',['token'=>(string)(platformPeriodData()['token'] ?? '')]);
    $data = json_decode($response['raw'],true);
    $number = null;
    foreach ($data['requests'] ?? [] as $row) if (($row['id'] ?? '') === $request && in_array($row['status'] ?? '',['completed','certified'],true)) $number = $row['constanciaNumber'] ?? null;
    if (!hmAssetCertificateValid(['constancia'=>$number])) throw new HashcodMarketInputError('Constancia no vigente.',409);
    $owner = hashcodMarketDecode(sharedKvGet(HM_OWNER_NS,$request));
    return hmAssetWrite(static function(array &$state) use ($session,$request,$name,$number,$owner):array {
        foreach ($state['assets'] as $id=>$old) {
            if ((($old['file'] ?? '') === ($owner['file'] ?? '') || ($old['constancia'] ?? '') === $number) && ($old['request'] ?? '') !== $request) throw new HashcodMarketInputError('Este archivo ya tiene un registro de mercado.',409);
            if ($old['request'] === $request) {
                if ($old['owner'] !== $session['uid']) throw new HashcodMarketInputError('Activo no disponible.',403);
                if ($old['constancia'] !== $number) throw new HashcodMarketInputError('La constancia cambió; se requiere revisión.',409);
                $state['assets'][$id]['active'] = true;
                $state['assets'][$id]['name'] = $name;
                $state['assets'][$id]['consentedAt'] = time();
                return ['id'=>$id,'name'=>$name,'active'=>true,'constancia'=>$number];
            }
        }
        if (count($state['assets']) >= 1000) throw new HashcodMarketInputError('Capacidad del registro alcanzada.',409);
        $id = 'ma_'.bin2hex(random_bytes(16));
        $state['assets'][$id] = ['id'=>$id,'request'=>$request,'file'=>$owner['file'],'owner'=>$session['uid'],'name'=>$name,'constancia'=>$number,'active'=>true,'consentedAt'=>time()];
        return ['id'=>$id,'name'=>$name,'active'=>true,'constancia'=>$number];
    });
}
function hmAssetRevoke(array $body): void {
    $session = hmAssetSession(); $id=hmAssetId($body['id'] ?? null);
    hmAssetWrite(static function(array &$state) use($id,$session):bool {
        if (($state['assets'][$id]['owner'] ?? '') !== $session['uid']) throw new HashcodMarketInputError('Activo no disponible.',404);
        $state['assets'][$id]['active']=false; $state['assets'][$id]['revokedAt']=time(); return true;
    });
}
function hmAssetComposition(mixed $members): array {
    if (!is_array($members) || !array_is_list($members) || count($members)<1 || count($members)>25) throw new HashcodMarketInputError('Selecciona entre 1 y 25 activos autorizados.',422);
    $out=[]; $total=0;
    foreach ($members as $member) {
        if (!is_array($member)) throw new HashcodMarketInputError('Composición inválida.',422);
        $id=hmAssetId($member['id'] ?? null); $weight=$member['weight'] ?? null;
        if (isset($out[$id]) || !is_int($weight) || $weight<1 || $weight>10000) throw new HashcodMarketInputError('Activo o ponderación no válida.',422);
        $total+=$weight; $out[$id]=['id'=>$id,'weight'=>$weight];
    }
    if ($total!==10000) throw new HashcodMarketInputError('Las ponderaciones deben sumar 100%.',422);
    ksort($out); return array_values($out);
}
/** A verified settlement adapter calls this server-side, never from the administrator/browser. */
function hmAssetObservation(array $event): array {
    $id=hmAssetId($event['asset'] ?? null);
    $ref=$event['reference'] ?? null; $cents=$event['unitUsdCents'] ?? null; $at=$event['timestamp'] ?? null;
    $source=$event['source'] ?? null;
    if (!is_string($ref)||!preg_match('/^[A-Za-z0-9._:-]{1,100}$/D',$ref)||!is_int($cents)||$cents<1||$cents>999999999||!is_int($at)||$at<time()-86400||$at>time()||!is_string($source)||!preg_match('/^[A-Za-z0-9._:-]{1,64}$/D',$source)) throw new HashcodMarketInputError('Observación inválida.',422);
    $asset=hmAssetState()['assets'][$id] ?? null;
    if (!$asset || !($asset['active'] ?? false) || !hmAssetCertificateValid($asset)) throw new HashcodMarketInputError('Activo no autorizado.',409);
    $key=hash('sha256',$source."\0".$ref);
    return hmAssetWrite(static function(array &$state) use($id,$ref,$cents,$at,$source,$key):array {
        if (!($state['assets'][$id]['active'] ?? false)) throw new HashcodMarketInputError('Activo no autorizado.',409);
        $entry=['asset'=>$id,'reference'=>$ref,'unitUsdCents'=>$cents,'timestamp'=>$at,'source'=>$source];
        if (isset($state['events'][$key])) {
            if ($state['events'][$key] !== $entry) throw new HashcodMarketInputError('Referencia ya utilizada con otros datos.',409);
            return ['duplicate'=>true];
        }
        if (count($state['events'])>=100000) throw new HashcodMarketInputError('Capacidad del diario alcanzada; archivar antes de continuar.',409);
        $last = end($state['events']);
        if ($last && $last['timestamp']>$at) throw new HashcodMarketInputError('Observación anterior al último evento del diario.',409);
        $state['events'][$key]=$entry; return ['duplicate'=>false];
    });
}
function hmAssetIndexHistory(array $instrument,string $interval): array {
    $state=hmAssetState(); $members=$instrument['members'] ?? []; $composition=[]; $weights=[]; $eligible=true;
    foreach ($members as $m) {
        $a=$state['assets'][$m['id']] ?? null;
        if (!$a) {$eligible=false;continue;}
        $public=hmAssetPublic($a); if (!$public['active']) {$eligible=false;continue;}
        $composition[]=$public+['weight'=>$m['weight']]; $weights[$m['id']]=$m['weight'];
    }
    $status=$eligible ? 'awaiting_observations' : 'suspended';
    $candles=[]; $asOf=null; $value=null;
    if ($eligible && $weights) {
        $events=array_values(array_filter($state['events'],static fn(array $e):bool=>isset($weights[$e['asset']])));
        usort($events,static fn(array $a,array $b):int=>$a['timestamp']<=>$b['timestamp']);
        $latest=[];$base=[];$bars=[];$seconds=HASHCOD_MARKET_INTERVALS[$interval];$created=$instrument['compositionAt'] ?? time();
        foreach ($events as $event) {
            $latest[$event['asset']]=$event['unitUsdCents'];
            if (count($latest)!==count($weights) || $event['timestamp']<$created) continue;
            if (!$base) $base=$latest;
            $value=0.0;foreach($weights as $id=>$weight) $value+=($weight/10000)*($latest[$id]/$base[$id])*1000;
            $asOf=$event['timestamp'];$bucket=intdiv($asOf,$seconds)*$seconds;
            if (!isset($bars[$bucket])) $bars[$bucket]=['time'=>$bucket,'open'=>$value,'high'=>$value,'low'=>$value,'close'=>$value];
            else {$bars[$bucket]['high']=max($bars[$bucket]['high'],$value);$bars[$bucket]['low']=min($bars[$bucket]['low'],$value);$bars[$bucket]['close']=$value;}
        }
        if ($base) {$status='observed';$candles=array_slice(array_values($bars),-HASHCOD_MARKET_MAX_BARS);}
    }
    $instrument=hashcodMarketInstrumentView($instrument);
    return ['instrument'=>$instrument,'candles'=>$candles,'interval'=>$interval,'asOf'=>$asOf,'availableIntervals'=>$candles?array_keys(HASHCOD_MARKET_INTERVALS):[],'runner'=>null,'assetIndex'=>['status'=>$status,'value'=>$value,'composition'=>$composition,'method'=>'weighted-price-relatives','basePoints'=>1000]];
}
