const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const php = process.env.PHP_PATH || 'php';
const caddy = process.env.CADDY_PATH || 'caddy';
async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitFor(url, processes) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (processes.some(process => process.exitCode !== null)) throw new Error('Asset fixture process exited before listening.');
    try { await fetch(url, { signal: AbortSignal.timeout(500) }); return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Asset fixture failed to listen.');
}
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hashcod-markdown-routes-'));
  const processes = [];
  let diagnostics = '';
  try {
    // Execute the real guard in isolation from unrelated runtime services.
    const source = await fs.readFile(path.join(root, 'security.php'), 'utf8');
    const guard = source.match(/^function securityIsAllowedStatic\([^\n]*\n[\s\S]*?^\}/m)?.[0];
    assert.match(guard, /^function securityIsAllowedStatic\(/);
    const allowed = ['/components/markdown/pglite.data', '/components/markdown/vector.tar.gz'];
    const denied = ['/tools/markdown-edit/runtime/test.js', '/tools/markdown-edit/runtime/test.css', '/components/markdown/other.data', '/components/markdown/other.tar.gz', '/components/pglite.data', '/private/backup.gz', '/data_storage/pglite.data', '/components/markdown/pglite.data/extra'];
    const check = path.join(directory, 'check.php');
    await fs.writeFile(check, '<?php\n' + guard + '\nforeach (json_decode($argv[1], true) as $uri) echo json_encode([$uri, securityIsAllowedStatic($uri)]) . "\\n";');
    const decisions = execFileSync(php, [check, JSON.stringify([...allowed, ...denied])], { encoding: 'utf8' }).trim().split('\n').map(line => JSON.parse(line));
    for (const [uri, decision] of decisions) assert.equal(decision, allowed.includes(uri), `PHP static guard: ${uri}`);

    const site = path.join(directory, 'site');
    for (const uri of [...allowed, ...denied.filter(uri => !uri.endsWith('/extra'))]) {
      const file = path.join(site, uri); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, `fixture:${uri}`);
    }
    const router = path.join(directory, 'router.php');
    await fs.writeFile(router, '<?php\n' + guard + '\nheader("X-Markdown-Test-PHP-Guard: 1"); $uri=parse_url($_SERVER["REQUEST_URI"], PHP_URL_PATH); if (!securityIsAllowedStatic($uri)) { http_response_code(404); exit; } $file=' + JSON.stringify(site) + '.$uri; if (!is_file($file)) { http_response_code(404); exit; } header("Content-Type: application/octet-stream"); if ($_SERVER["REQUEST_METHOD"] !== "HEAD") readfile($file);');
    const phpPort = await freePort(), caddyPort = await freePort();
    const run = (command, args, env = process.env) => {
      const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', data => { diagnostics += data; }); child.stderr.on('data', data => { diagnostics += data; });
      child.on('error', error => { diagnostics += error.message; }); processes.push(child); return child;
    };
    run(php, ['-S', `127.0.0.1:${phpPort}`, router]);
    const production = await fs.readFile(path.join(root, 'Caddyfile'), 'utf8');
    const fixture = production.replace(/\/var\/www\/html(?:\/[\w-]+)?/g, value => JSON.stringify(site + value.slice('/var/www/html'.length))).replaceAll('127.0.0.1:8001', `127.0.0.1:${phpPort}`);
    const config = path.join(directory, 'Caddyfile'); await fs.writeFile(config, fixture);
    run(caddy, ['run', '--config', config, '--adapter', 'caddyfile'], { ...process.env, PORT: String(caddyPort) });
    await waitFor(`http://127.0.0.1:${caddyPort}/missing`, processes);
    for (const origin of [`http://127.0.0.1:${phpPort}`, `http://127.0.0.1:${caddyPort}`]) {
      for (const uri of allowed) {
        const response = await fetch(`${origin}${uri}?v=2`);
        assert.equal(response.status, 200, `${origin}: ${uri}`);
        assert.equal(await response.text(), `fixture:${uri}`);
        assert.equal(response.headers.get('x-markdown-test-php-guard'), origin.endsWith(`:${phpPort}`) ? '1' : null, 'Caddy serves exact data assets directly; loopback uses the real PHP guard');
      }
      for (const uri of denied) assert.equal((await fetch(`${origin}${uri}`)).status, 404, `Unrelated data/archive remains denied: ${uri}`);
    }
    console.log('PASS: actual PHP static guard and production Caddy routing serve only the two Markdown data assets; unrelated data/archives remain denied.');
  } catch (error) { if (diagnostics) console.error(diagnostics.slice(-4000)); throw error; }
  finally {
    for (const child of processes) child.kill();
    await Promise.all(processes.map(child => child.exitCode !== null ? Promise.resolve() : new Promise(resolve => { child.once('exit', resolve); setTimeout(resolve, 1000).unref(); })));
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

