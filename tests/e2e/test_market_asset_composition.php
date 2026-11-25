<?php
declare(strict_types=1);
require_once dirname(__DIR__,2).'/hashcod-market-lib.php';
function checkAsset(bool $ok,string $message):void { if (!$ok) throw new RuntimeException($message); }
function rejectAsset(callable $fn):void { try {$fn();} catch(HashcodMarketInputError $e){return;} throw new RuntimeException('Invalid input accepted'); }
$a='ma_'.str_repeat('a',32);$b='ma_'.str_repeat('b',32);
$members=hmAssetComposition([['id'=>$b,'weight'=>5000],['id'=>$a,'weight'=>5000]]);
checkAsset($members[0]['id']===$a,'Canonical order');
rejectAsset(fn()=>hmAssetComposition([['id'=>$a,'weight'=>9000]]));
rejectAsset(fn()=>hmAssetComposition([['id'=>$a,'weight'=>5000],['id'=>$a,'weight'=>5000]]));
rejectAsset(fn()=>hmAssetComposition([['id'=>'bad','weight'=>10000]]));
$record=hashcodMarketNormalizeInstrument(['symbol'=>'BCU','name'=>'BECLU','provider'=>'ignored','kind'=>'index','active'=>false,'source'=>'import','recipeMode'=>'assets','runnerMode'=>'demo','members'=>$members]);
checkAsset($record['source']==='assets' && $record['provider']==='Hashcod Digital Assets' && $record['synthetic']===false,'Asset mode is distinct');
echo "PASS asset composition validation\n";
