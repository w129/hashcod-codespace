const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../center-empty-state-build/code-to-files.js'), 'utf8');
  const { sendCodeToFiles } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const accepting = new EventTarget();
  let received;
  accepting.addEventListener('hashcod:files-upload', event => { received = event.detail; event.detail.accepted = true; });
  const code = '\ufeff// español, 日本語, 😀\r\nconst text = "<script>no ejecutar</script>";\r\n';
  const file = sendCodeToFiles({ code, filename: 'my-component.tsx' }, accepting);
  assert.equal(file.name, 'my-component.tsx');
  assert.equal(file.type, 'text/plain;charset=utf-8');
  // File.text() removes a UTF-8 BOM; compare bytes to retain the exact source, including BOM/CRLF.
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new TextEncoder().encode(code));
  assert.equal(received.file, file);
  assert.equal(received.source, 'hatch-code');
  assert.equal(received.accepted, true);
  const empty = sendCodeToFiles({ code: '', filename: 'main.py' }, accepting);
  assert.equal(empty.size, 0);
  assert.equal(empty.name, 'main.py');
  assert.throws(() => sendCodeToFiles({ code, filename: 'script.js' }, new EventTarget()), /Files no está disponible/);
  const busy = new EventTarget();
  busy.addEventListener('hashcod:files-upload', event => { event.detail.reason = 'Files está subiendo otro archivo.'; });
  assert.throws(() => sendCodeToFiles({ code, filename: 'main.rs' }, busy), /subiendo otro archivo/);
  for (const filename of ['', '../index.ts', 'folder/main.go', 'bad\\name.ts', 'bad\u0000.ts', 'a'.repeat(256)]) {
    assert.throws(() => sendCodeToFiles({ code, filename }, accepting), /preparar este bloque/);
  }
  assert.throws(() => sendCodeToFiles({ code: null, filename: 'main.c' }, accepting), /preparar este bloque/);
  console.log('PASS: exact UTF-8/BOM/CRLF source bytes, filename/extension, empty files, accepted/rejected/busy handoff, malformed input.');
})().catch(error => { console.error(error); process.exitCode = 1; });
