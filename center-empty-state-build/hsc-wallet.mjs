const encoder = new TextEncoder();
const format = 'hashcod-wallet-v1';
const algorithm = 'Ed25519';
const iterations = 600000;

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function decode(value, size, maxSize = size) {
  if (typeof value !== 'string' || value.length < 4 * Math.ceil(size / 3) || value.length > 4 * Math.ceil(maxSize / 3)) {
    throw new Error('Formato de respaldo inválido.');
  }
  const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0));
  if (bytes.length < size || bytes.length > maxSize) throw new Error('Formato de respaldo inválido.');
  return bytes;
}

async function deriveKey(passphrase, salt) {
  const secret = encoder.encode(passphrase);
  try {
    const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  } finally {
    secret.fill(0);
  }
}

async function walletAddress(publicBytes) {
  const digest = await crypto.subtle.digest('SHA-256', publicBytes);
  return 'hsc1-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function createHscWallet(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 256) {
    throw new Error('La frase debe tener entre 12 y 256 caracteres.');
  }
  const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const privateBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey));
  try {
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: publicBytes }, key, privateBytes);
    return {
      address: await walletAddress(publicBytes),
      backup: { format, publicKey: encode(publicBytes), salt: encode(salt), iv: encode(iv), encrypted: encode(encrypted) }
    };
  } finally {
    privateBytes.fill(0);
  }
}

async function withHscPrivateKey(backup, passphrase, useKey) {
  if (backup?.format !== format) throw new Error('Formato de respaldo inválido.');
  const publicBytes = decode(backup.publicKey, 32);
  const salt = decode(backup.salt, 16);
  const iv = decode(backup.iv, 12);
  const encrypted = decode(backup.encrypted, 64, 256);
  const key = await deriveKey(passphrase, salt);
  const privateBytes = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: publicBytes }, key, encrypted
  ));
  try {
    const privateKey = await crypto.subtle.importKey('pkcs8', privateBytes, algorithm, false, ['sign']);
    return await useKey(privateKey, publicBytes);
  } finally {
    privateBytes.fill(0);
  }
}

export function verifyHscWallet(backup, passphrase) {
  return withHscPrivateKey(backup, passphrase, async (privateKey, publicBytes) => {
    const publicKey = await crypto.subtle.importKey('raw', publicBytes, algorithm, false, ['verify']);
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const signature = await crypto.subtle.sign(algorithm, privateKey, challenge);
    if (!(await crypto.subtle.verify(algorithm, publicKey, signature, challenge))) {
      throw new Error('Las claves del respaldo no coinciden.');
    }
    return walletAddress(publicBytes);
  });
}

export function signHscTransfer(backup, passphrase, record, to) {
  const { network, number, ownership } = record;
  return withHscPrivateKey(backup, passphrase, async (privateKey, publicBytes) => {
    if (await walletAddress(publicBytes) !== ownership.address) throw new Error('El respaldo debe pertenecer a la billetera titular.');
    const message = ['hashcod-hsc-transfer-v1', network, number, ownership.hash, ownership.address, to].join('\n');
    const signature = await crypto.subtle.sign(algorithm, privateKey, encoder.encode(message));
    return { publicKey: encode(publicBytes), signature: encode(signature) };
  });
}

export function signHscPayment(backup, passphrase, network, payment) {
  const { from, to, units, previous } = payment;
  return withHscPrivateKey(backup, passphrase, async (privateKey, publicBytes) => {
    if (await walletAddress(publicBytes) !== from) throw new Error('El respaldo debe pertenecer a la billetera emisora.');
    const message = ['hashcod-hsc-payment-v1', network, from, to, units, previous].join('\n');
    const signature = await crypto.subtle.sign(algorithm, privateKey, encoder.encode(message));
    return { publicKey: encode(publicBytes), signature: encode(signature) };
  });
}
