// Sello happier-e2ee de GitDock (first-screen-branched-menu-build/code-editor/gitdock/seal.mjs), real y sin red:
//  - lo que sella el navegador (Web Crypto) lo abren dos implementaciones independientes escritas aquí: Java (javax.crypto, la
//    misma API que HappierCrypto.java de gitdock) y Python (cryptography); y lo que sella Python lo abre seal.mjs;
//  - frase equivocada, sobre alterado, iteraciones fuera de rango y bloque roto se rechazan; el texto alrededor del bloque se respeta.
//   node tests/test_gitdock_seal.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { sealText, unsealText, isSealed, SEAL_ITERATIONS } from '../first-screen-branched-menu-build/code-editor/gitdock/seal.mjs';

let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };
const rejects = async (p, re, m) => { await assert.rejects(p, re, m); checks++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-seal-'));
const pass = 'frase de prueba ñandú 2026';
const secret = 'Claves del despliegue:\n- servidor: ñ ✓ 🔐\r\n- fin\n';

try {
  const block = await sealText(secret, pass);
  ok(isSealed(block) && block.startsWith('```happier-e2ee\n{') && block.endsWith('\n```'), 'bloque happier-e2ee');
  const env = JSON.parse(block.split('\n')[1]);
  ok(JSON.stringify(Object.keys(env)) === '["alg","kdf","iterations","salt","iv","tag_bits","ciphertext"]' && env.iterations === SEAL_ITERATIONS && env.tag_bits === 128, 'campos y orden de HappierCrypto');
  ok(Buffer.from(env.salt, 'base64').length === 16 && Buffer.from(env.iv, 'base64').length === 12, 'sal 16 y nonce 12 bytes');
  ok(!block.includes('servidor') && !block.includes('despliegue'), 'el texto no aparece en el sobre');
  ok(await unsealText(block, pass) === secret.replace(/\r\n/g, '\n'), 'abre con la frase (saltos LF, como gitdock)');

  // Java: javax.crypto con los parámetros de HappierCrypto (PBKDF2WithHmacSHA256, AES/GCM/NoPadding, 128 bits)
  fs.writeFileSync(path.join(tmp, 'Open.java'), `import javax.crypto.*; import javax.crypto.spec.*; import java.util.Base64; import java.nio.charset.StandardCharsets;
public class Open { public static void main(String[] a) throws Exception {
  Base64.Decoder d = Base64.getDecoder(); byte[] salt = d.decode(a[1]), iv = d.decode(a[2]), ct = d.decode(a[3]); int it = Integer.parseInt(a[4]);
  byte[] k = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(new String(d.decode(a[0]), StandardCharsets.UTF_8).toCharArray(), salt, it, 256)).getEncoded();
  Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(k, "AES"), new GCMParameterSpec(128, iv));
  System.out.print(Base64.getEncoder().encodeToString(c.doFinal(ct))); } }`);
  execFileSync('javac', ['-d', tmp, path.join(tmp, 'Open.java')], { stdio: 'pipe' });
  // la frase va en Base64: así los argumentos no dependen de la configuración regional de la JVM
  const jout = execFileSync('java', ['-cp', tmp, 'Open', Buffer.from(pass).toString('base64'), env.salt, env.iv, env.ciphertext, String(env.iterations)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  ok(Buffer.from(jout, 'base64').toString('utf8') === secret.replace(/\r\n/g, '\n'), 'Java (javax.crypto, como gitdock) abre lo que selló el navegador');

  // Python: abre lo del navegador y sella algo que el navegador abre
  const py = path.join(tmp, 'seal.py');
  fs.writeFileSync(py, `import sys, json, base64, hashlib, os
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
mode, pw, arg = sys.argv[1], sys.argv[2].encode(), sys.argv[3]
if mode == 'open':
    e = json.loads(arg); k = hashlib.pbkdf2_hmac('sha256', pw, base64.b64decode(e['salt']), e['iterations'], 32)
    sys.stdout.write(base64.b64encode(AESGCM(k).decrypt(base64.b64decode(e['iv']), base64.b64decode(e['ciphertext']), None)).decode())
else:
    salt, iv = os.urandom(16), os.urandom(12); k = hashlib.pbkdf2_hmac('sha256', pw, salt, 100000, 32)
    e = {'alg': 'AES-256-GCM', 'kdf': 'PBKDF2WithHmacSHA256', 'iterations': 100000, 'salt': base64.b64encode(salt).decode(), 'iv': base64.b64encode(iv).decode(),
         'tag_bits': 128, 'ciphertext': base64.b64encode(AESGCM(k).encrypt(iv, arg.encode(), None)).decode()}
    sys.stdout.write('\`\`\`happier-e2ee\\n' + json.dumps(e) + '\\n\`\`\`')
`);
  const pout = execFileSync('python3', ['-I', py, 'open', pass, JSON.stringify(env)], { encoding: 'utf8' });
  ok(Buffer.from(pout, 'base64').toString('utf8') === secret.replace(/\r\n/g, '\n'), 'Python (cryptography) abre lo que selló el navegador');
  const fromPy = execFileSync('python3', ['-I', py, 'seal', pass, 'sellado en Python con 100 000 iteraciones'], { encoding: 'utf8' });
  ok(await unsealText('Antes\n\n' + fromPy + '\n\nDespués', pass) === 'Antes\n\nsellado en Python con 100 000 iteraciones\n\nDespués', 'seal.mjs abre lo que selló Python, respetando el texto alrededor');

  // rechazos
  await rejects(unsealText(block, 'otra frase cualquiera'), /La frase no abre/, 'frase equivocada');
  const ctb = Buffer.from(env.ciphertext, 'base64'); ctb[3] ^= 1;
  await rejects(unsealText('```happier-e2ee\n' + JSON.stringify({ ...env, ciphertext: ctb.toString('base64') }) + '\n```', pass), /La frase no abre/, 'sobre alterado (GCM lo detecta)');
  await rejects(unsealText('```happier-e2ee\n' + JSON.stringify({ ...env, iterations: 2000000 }) + '\n```', pass), /iteraciones/, 'más de 1 000 000 iteraciones');
  await rejects(unsealText('```happier-e2ee\n' + JSON.stringify({ ...env, alg: 'ROT13' }) + '\n```', pass), /no conoce/, 'algoritmo desconocido');
  await rejects(unsealText('```happier-e2ee\n{roto\n```', pass), /JSON/, 'JSON roto');
  await rejects(unsealText('```happier-e2ee\nsin cierre', pass), /incompleto/, 'bloque sin cerrar');
  await rejects(sealText('x', 'corta'), /8 caracteres/, 'frase corta');
  ok(await unsealText('sin sello', '') === 'sin sello', 'texto sin sello: igual');
  const a = await sealText('mismo', pass), b = await sealText('mismo', pass);
  ok(a !== b, 'sal y nonce nuevos cada vez');
  console.log(`gitdock sello: ${checks} checks passed (Web Crypto ↔ Java javax.crypto ↔ Python cryptography)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
