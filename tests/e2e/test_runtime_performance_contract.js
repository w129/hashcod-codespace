'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoDir = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(repoDir, file), 'utf8');

const ux = read('components/hashcod-ux-system.js');
const footer = read('components/platform-entry-capability-footer.js');
const admin = read('components/admin-device.js');
const local = read('laragon-local-entry.php');

assert(ux.includes('const pendingRoots = new Set()'), 'UX mutation work must be batched');
assert(ux.includes('requestIdleCallback'), 'UX mutation processing must use idle time when available');
assert(ux.includes('processed >= 24'), 'UX mutation batches must be bounded');
assert(ux.includes("document.visibilityState !== 'hidden'"), 'UX mutation work must pause while the tab is hidden');

assert(footer.includes('if (mount()) observer.disconnect();'), 'capability footer observer must disconnect after mount');
assert(footer.includes('15000'), 'capability footer observer must have a bounded lifetime');

assert(admin.includes('let codeKeyObserver = null'), 'admin observer must be lifecycle-managed');
assert(admin.includes('codeKeyObserver.observe(root'), 'admin observer must be scoped to its local root');
assert(admin.includes("'hashcod:final-entry-screen'"), 'admin boot observer must stop after entry handoff');

console.log('PASS: Hashcod runtime avoids frequent polling, pauses hidden work and batches DOM/layout work.');

assert(local.includes('echo l8_apply_csp_nonce(mldsaGateHtml(hashcodLaragonBasePath(), true));'), 'local entry must render the current single screen with CSP nonces');
