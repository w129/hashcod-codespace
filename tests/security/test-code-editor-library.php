<?php
declare(strict_types=1);
require_once __DIR__ . '/../../code-editor-library-lib.php';
function check(bool $ok, string $msg): void { if (!$ok) throw new RuntimeException($msg); echo "PASS $msg\n"; }
function reject(callable $fn, int $code, string $msg): void { try { $fn(); } catch (DomainException $e) { check($e->getCode() === $code, $msg); return; } throw new RuntimeException('Expected rejection: ' . $msg); }
$id = str_repeat('a',32); $other = str_repeat('b',32);
$doc = "# Documento\n~~~hashcod-trace\nTexto y código\n~~~\nñ";
$file = ['id'=>$id,'name'=>'src/prueba.md','doc'=>$doc,'highlighted'=>[1,2,2,-1,'3']];
[$files,$meta] = hceLibraryMutate([],['action'=>'save','revision'=>null,'file'=>$file]);
check($files[$id]['doc']===$doc && $files[$id]['highlighted']===[1,2], 'exact document and valid highlights');
check(!isset($meta['doc']) && $meta['bytes']===strlen($doc), 'metadata excludes source');
check(hceLibraryDecode(json_encode($files,JSON_THROW_ON_ERROR))===$files, 'persistent JSON roundtrip');
check(hceLibraryKey('account-a')!==hceLibraryKey('account-b'), 'distinct account keys');
$rev=$meta['revision']; $file['name']='src/nuevo.md';
[$next,$newMeta]=hceLibraryMutate($files,['action'=>'save','revision'=>$rev,'file'=>$file]);
check($newMeta['revision']!==$rev && $next[$id]['name']==='src/nuevo.md' && count($next)===1, 'rename and update same record');
reject(fn()=>hceLibraryMutate($next,['action'=>'save','revision'=>$rev,'file'=>$file]),409,'stale save rejected');
reject(fn()=>hceLibraryMutate($next,['action'=>'delete','id'=>$id,'revision'=>$rev]),409,'stale delete rejected');
reject(fn()=>hceLibraryMutate($next,['action'=>'save','revision'=>null,'file'=>array_replace($file,['id'=>$other])]),409,'duplicate name rejected');
foreach (['../a.md','/a.md','src//a.md','src/./a.md','src\\a.md'] as $bad) reject(fn()=>hceLibraryFile(array_replace($file,['name'=>$bad])),400,'invalid path '.$bad);
reject(fn()=>hceLibraryFile(array_replace($file,['doc'=>str_repeat('x',HCE_FILE_MAX+1)])),413,'file size ceiling');
[$empty,$deleted]=hceLibraryMutate($next,['action'=>'delete','id'=>$id,'revision'=>$newMeta['revision']]);
check($empty===[] && $deleted===null,'explicit deletion');
reject(fn()=>hceLibraryMutate($empty,['action'=>'save','revision'=>$newMeta['revision'],'file'=>$file]),409,'stale update cannot recreate deleted file');
check(hceLibraryDecode(null)===[],'empty account starts empty');
