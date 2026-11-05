#!/usr/bin/env node
'use strict';
// npx hashcod-constancia HC-2026-000001 [--base https://hashcodcodespace.dev]
// npx hashcod-constancia --file credencial.jsonld --did did.json
const fs = require('node:fs');
const { verifyConstancia, verifyCredential } = require('./index.js');
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
(async () => {
  let out;
  if (opt('--file')) {
    if (!opt('--did')) throw new Error('--file necesita --did (did.json del emisor)');
    const bytes = fs.readFileSync(opt('--file'));
    out = verifyCredential(JSON.parse(bytes.toString('utf8')), JSON.parse(fs.readFileSync(opt('--did'), 'utf8')));
    out.bytesCanonical = require('node:crypto').createHash('sha512').update(bytes).digest('hex') === out.fingerprint;
    out.ok = out.ok && out.bytesCanonical;
  } else {
    const number = args.find(a => /^HC-\d{4}-\d{6}$/.test(a));
    if (!number) throw new Error('uso: hashcod-constancia HC-AAAA-NNNNNN [--base https://…] | --file X.jsonld --did did.json');
    out = await verifyConstancia(number, { base: opt('--base') });
  }
  console.log(out.ok ? `✓ Firma válida (${out.verificationMethod})\n  Huella SHA-512: ${out.fingerprint}` : `✗ No válida: ${out.reason}${out.bytesCanonical === false ? ' (los bytes no son la credencial canónica)' : ''}`);
  process.exitCode = out.ok ? 0 : 1;
})().catch(e => { console.error('✗ ' + e.message); process.exitCode = 2; });
