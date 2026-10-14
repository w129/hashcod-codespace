<?php
// Public documentation: built output in sync with its sources, links/images resolve, no scripts or inline styles, safe Markdown, router behaviour, changelog images.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
$tmp = sys_get_temp_dir() . '/docs-test-' . bin2hex(random_bytes(4)); mkdir($tmp);
$norm = fn(string $h) => preg_replace('/Última actualización: \d{4}-\d{2}-\d{2}/u', 'Última actualización: X', $h);

// 1. the committed docs-site is exactly what the sources build (nobody edited the output by hand / forgot to rebuild)
exec('DOCS_OUT=' . escapeshellarg("$tmp/out") . ' node ' . escapeshellarg("$root/scripts/build-docs.mjs") . ' 2>&1', $o, $code);
check($code === 0, 'el generador construye sin errores: ' . implode(' ', $o));
$a = array_map('basename', glob("$root/docs-site/*.html")); $b = array_map('basename', glob("$tmp/out/*.html")); sort($a); sort($b);
check($a === $b && count($a) >= 10, 'mismas paginas que construye el generador (' . count($a) . ')');
foreach ($a as $f) check($norm(file_get_contents("$root/docs-site/$f")) === $norm(file_get_contents("$tmp/out/$f")), "docs-site/$f esta al dia con docs-src (ejecuta: node scripts/build-docs.mjs)");
check(file_get_contents("$root/docs-site/docs.css") === file_get_contents("$tmp/out/docs.css"), 'docs.css al dia');

// 2. every page: structure, links, images, no active content
$slugs = array_map(fn($f) => basename($f, '.html'), $a);
foreach ($a as $f) {
    $h = file_get_contents("$root/docs-site/$f");
    check(preg_match('/<title>[^<]+ · Documentación de Hashcod Codespace<\/title>/u', $h) === 1 && strpos($h, '<h1') !== false, "$f: titulo y h1");
    check(stripos($h, '<script') === false && !preg_match('/\son[a-z]+\s*=/i', $h) && stripos($h, 'javascript:') === false && !preg_match('/\sstyle\s*=/i', $h), "$f: sin scripts, manejadores ni estilos en linea (CSP estricta)");
    check(!preg_match('/(src|href)="https?:\/\/[^"]+\.(js|css)"/i', $h), "$f: sin recursos externos");
    preg_match_all('/href="([^"]+)"/', $h, $mm);
    foreach ($mm[1] as $href) {
        if (preg_match('~^/docs-site/(docs\.css\?v=[a-f0-9]{8}|img/[A-Za-z0-9._-]+)$~', $href, $asset)) { check(is_file($root . preg_replace('/\?.*/', '', $href)), "$f: el recurso $href existe"); continue; }
        if (preg_match('~^(https?://|#|/privacy$|/$)~', $href)) continue;
        $path = preg_replace('/#.*/', '', $href); $slug = $path === '/docs' ? 'index' : preg_replace('~^/docs/~', '', $path);
        check(in_array($slug, $slugs, true), "$f: el enlace $href lleva a una pagina que existe");
    }
    preg_match_all('/src="(\/docs-site\/[^"]+)"/', $h, $im);
    foreach ($im[1] as $src) check(is_file($root . $src), "$f: la imagen $src existe");
    check(preg_match_all('/<img [^>]*alt="[^"]+"/', $h) === preg_match_all('/<img /', $h), "$f: todas las imagenes tienen texto alternativo");
}

// 3. changelog: every entry has an image, newest first, kinds labelled honestly
$cl = json_decode(file_get_contents("$root/docs-src/changelog.json"), true); $e = $cl['entries'];
check(count($e) >= 20, 'changelog con ' . count($e) . ' entradas');
$dates = array_column($e, 'date'); $sorted = $dates; rsort($sorted); check($dates === $sorted, 'changelog ordenado de nuevo a antiguo');
$html = file_get_contents("$root/docs-site/changelog.html");
check(substr_count($html, '<article class="entry">') === count($e) && substr_count($html, '<article class="entry"><img') === count($e), 'cada entrada del changelog lleva imagen');
check(substr_count($html, 'Captura real') >= 2 && substr_count($html, 'Ilustración') >= 10, 'etiquetas: capturas reales e ilustraciones se distinguen');
foreach ($e as $x) if (!empty($x['image'])) check(is_file("$root/docs-src/img/{$x['image']}"), "imagen del changelog {$x['image']} existe");

// 4. Markdown is never raw HTML: hostile sources are escaped or rejected
mkdir("$tmp/src/img", 0777, true); copy("$root/docs-src/docs.css", "$tmp/src/docs.css");
file_put_contents("$tmp/src/01-a.md", "---\ntitle: A\nslug: index\n---\n# A\n<script>alert(1)</script> <img src=x onerror=alert(2)>\n\n[mala](javascript:alert(3)) y [rota](no-existe)\n");
file_put_contents("$tmp/src/changelog.json", json_encode(['note' => 'x', 'entries' => []]));
exec('DOCS_SRC=' . escapeshellarg("$tmp/src") . ' DOCS_OUT=' . escapeshellarg("$tmp/o2") . ' node ' . escapeshellarg("$root/scripts/build-docs.mjs") . ' 2>&1', $o2, $c2);
check($c2 === 1 && strpos(implode("\n", $o2), 'URL no permitida') !== false && strpos(implode("\n", $o2), 'enlace roto') !== false, 'el generador rechaza URL javascript: y enlaces rotos');
$built = is_file("$tmp/o2/index.html") ? file_get_contents("$tmp/o2/index.html") : '';
check($built === '' || (strpos($built, '<script>') === false && strpos($built, '<img src=x') === false), 'el HTML crudo del Markdown se escapa');

// 5. router: public, strict headers, safe slugs
$port = random_int(20000, 40000);
$srv = proc_open(['php', '-S', "127.0.0.1:$port", "$root/router.php"], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $p);
for ($i = 0; $i < 50; $i++) { if (@fsockopen('127.0.0.1', $port)) break; usleep(100000); }
$get = function (string $path) use ($port) { $c = curl_init("http://127.0.0.1:$port$path"); curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_TIMEOUT => 15, CURLOPT_FOLLOWLOCATION => false]); $r = (string)curl_exec($c); $st = curl_getinfo($c, CURLINFO_HTTP_CODE); $hs = (int)curl_getinfo($c, CURLINFO_HEADER_SIZE); curl_close($c); return [$st, substr($r, 0, $hs), substr($r, $hs)]; };
foreach (['/docs', '/docs/', '/docs/herramientas', '/docs/changelog', '/docs/faq'] as $u) { [$st, $hd, $bd] = $get($u); check($st === 200 && stripos($hd, "Content-Security-Policy: default-src 'none'") !== false && stripos($hd, 'X-Content-Type-Options: nosniff') !== false && strpos($bd, '<h1') !== false, "router: $u publico con CSP estricta"); }
foreach (['/docs/no-existe', '/docs/..%2f.env', '/docs/../router.php', '/docs/INDEX', '/docs/a.b', '/docs/' . str_repeat('a', 80)] as $u) { [$st, , $bd] = $get($u); check($st === 404 && strpos($bd, '<?php') === false, "router: $u -> 404"); }
[$st, $hd] = $get('/docs-site/docs.css'); check($st === 200 && stripos($hd, 'text/css') !== false, 'hoja de estilos servida como CSS');
[$st, $hd] = $get('/docs-site/img/captura-planes-pro.png'); check($st === 200 && stripos($hd, 'image/png') !== false, 'imagenes servidas por el manejador estatico');
[$st, , $bd] = $get('/docs-site/index.html'); check($st === 404 || stripos($hd, 'text/html') === false, 'el HTML crudo de docs-site no se sirve por la ruta estatica (solo /docs)');
proc_terminate($srv); proc_close($srv);
check(strpos(file_get_contents("$root/router.php"), "'~^/docs(?:/([a-z0-9-]{1,60}))?/?\$~'") !== false, 'router: la ruta limita el slug a [a-z0-9-]');

shell_exec('rm -rf ' . escapeshellarg($tmp));
echo "OK docs-site: $n checks\n";
