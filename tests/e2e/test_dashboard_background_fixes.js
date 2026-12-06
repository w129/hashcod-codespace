const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const router = read('router.php');
const blob = read('hashcod-workspace-blob.php');
const state = read('hashcod-workspace-state.php');
const images = read('hashcod-workspace-image-vault.php');
const product = read('components/product-image-cloud-sync.js');
const vault = read('components/workspace-image-vault-sync.js');
const universal = read('components/universal-cloud-persistence.js');
const period = read('center-empty-state-build/PlatformPeriod.jsx');
const entry = read('center-empty-state-build/entry.jsx');
const requests = read('center-empty-state-build/my-requests.js');
const dock = read('center-empty-state-build/tooldock/ToolDock.jsx');
const markdown = read('first-screen-branched-menu-build/code-editor/markdown-kit.js');
const toolsCss = read('center-empty-state-build/tokenization.css');
const tokenization = read('center-empty-state-build/TokenizationTool.jsx');
const guard = read('platform-period-lib.php');

for (const file of ['/hashcod-workspace-state.php', '/hashcod-workspace-blob.php', '/hashcod-workspace-image-vault.php']) {
  assert(router.includes(file), 'workspace controller must be registered before the generic *.php denial: ' + file);
}
assert(router.indexOf('/hashcod-workspace-blob.php') < router.indexOf("securityBootstrap('web')"), 'workspace blob must be routed before the web security denial');
assert(!router.includes('[token].php'), 'do not add a route for the unresolved /[token].php placeholder');

for (const source of [blob, state, images]) {
  assert(source.indexOf('platformPeriodGuard(') < source.indexOf("securityBootstrap('api')"), 'period guard stays ahead of the IP-ban bootstrap');
  assert(source.includes("securityBootstrap('api')"), 'workspace controller must still run the API security bootstrap');
}
assert(blob.includes("hcwbJson(['ok' => true, 'exists' => false])"), 'a missing product image is an empty result, not an HTTP 404');
assert(!blob.includes("'Workspace asset not found.'"), 'missing product image must not answer 404');
assert(product.includes('payload.exists===false'), 'product image client must treat exists:false as no remote file');
assert(product.includes('hashcodWhenPeriodReady(start)'), 'product image sync waits for the platform period');
assert(vault.includes('hashcodWhenPeriodReady(start)'), 'image vault sync waits for the platform period');
assert(universal.includes('hashcodWhenPeriodReady(start)'), 'workspace state sync waits for the platform period');
assert(period.includes('hashcod:platform-period-granted'), 'an active period notifies background polls');
assert(period.includes('__hashcodPeriodGrantedNotified'), 'the period event is dispatched once');
assert(entry.includes('hashcodPeriodReady()'), 'file vault cloud list waits for the platform period');
assert(entry.includes('error.status === 403'), 'a 403 stops the file-vault cloud poll');
assert(requests.includes('hashcod:platform-period-granted'), 'my-requests waits for the platform period');
assert(guard.includes('Inicia la sesión desde Entrar Gratis.'), 'the period guard message stays in place');

const escapeAt = dock.indexOf("if (e.key === 'Escape')");
const escapeBlock = dock.slice(escapeAt, escapeAt + 700);
assert(escapeBlock.indexOf("document.querySelector('dialog[open]')") < escapeBlock.indexOf('setExpanded(false)'), 'Escape still leaves an open native dialog alone');
assert(escapeBlock.includes('if (expandedRef.current) setExpanded(false)'), 'Escape leaves the full-screen tool dock');
assert(!escapeBlock.includes('else if (expandedRef.current)'), 'Escape must un-expand even when the tools menu has focus');

assert(entry.includes('function openTool(which)'), 'opening one tool closes the others');
assert(entry.includes('openTool("pdf")') && entry.includes('openTool("sherlock")') && entry.includes('openTool("cloudroom")') && entry.includes('openTool("hin")'), 'the tool row switches tools');
assert(toolsCss.includes('.htk-backdrop:not([data-htk-modal]) { pointer-events: none; }'), 'tool backdrops must not eat clicks on the row');
assert(tokenization.includes('data-htk-modal="1"'), 'tokenization stays a modal');

const guardAt = markdown.indexOf("text === '¡' || text === '¿'");
assert(guardAt !== -1 && guardAt < markdown.indexOf("text === '?' || text === '!'"), '¡ and ¿ are inserted once, before the Spanish opening-mark rule');
assert(markdown.includes("const open = text === '?' ? '¿' : '¡'"), 'typing ? or ! still opens the sentence');

console.log('Dashboard background, tool row and markdown pairing contracts OK');
