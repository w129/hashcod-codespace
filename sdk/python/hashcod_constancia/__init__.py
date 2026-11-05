"""hashcod-constancia: verify Hashcod constancias and webhooks without the platform. Standard library only (Python >= 3.8).

    verify_credential(credential, did_document) -> dict   eddsa-jcs-2022 against the issuer's did.json
    fingerprint(credential) -> str                       SHA-512 of the JCS bytes (the constancia's fingerprint)
    verify_webhook(secret, body, timestamp, signature)    HMAC-SHA256 over "timestamp.body", constant time, 5 min
    verify_constancia(number, base=...) -> dict           downloads JSON-LD + did.json over HTTPS and verifies
"""
import hashlib
import hmac
import json
import re
import time
import urllib.request

from ._ed25519 import verify as _ed25519_verify

__all__ = ['jcs', 'fingerprint', 'verify_credential', 'verify_webhook', 'verify_constancia', 'public_key_from_multikey']
__version__ = '1.0.0'

_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'


def jcs(value) -> str:
    """JSON Canonicalization Scheme (RFC 8785). Constancias contain only strings, integers, booleans and null."""
    if value is None or isinstance(value, bool):
        return json.dumps(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, list):
        return '[' + ','.join(jcs(v) for v in value) + ']'
    if isinstance(value, dict):
        keys = sorted(value, key=lambda k: k.encode('utf-16-be'))
        return '{' + ','.join(json.dumps(k, ensure_ascii=False) + ':' + jcs(value[k]) for k in keys) + '}'
    raise TypeError('JCS: only strings, integers, booleans, null, lists and objects appear in constancias')


def _b58decode(text: str):
    num = 0
    for ch in text:
        i = _ALPHABET.find(ch)
        if i < 0:
            return None
        num = num * 58 + i
    zeros = len(text) - len(text.lstrip('1'))
    body = num.to_bytes((num.bit_length() + 7) // 8, 'big') if num else b''
    return b'\x00' * zeros + body


def public_key_from_multikey(multibase: str):
    if not isinstance(multibase, str) or not multibase.startswith('z'):
        return None
    raw = _b58decode(multibase[1:])
    return raw[2:] if raw and len(raw) == 34 and raw[:2] == b'\xed\x01' else None


def fingerprint(credential: dict) -> str:
    return hashlib.sha512(jcs(credential).encode('utf-8')).hexdigest()


def verify_credential(credential: dict, did_document: dict) -> dict:
    """{'ok', 'reason', 'fingerprint', 'verificationMethod'}; reason: ok | proof | key_not_in_did | bad_signature_encoding | signature_mismatch"""
    proof = credential.get('proof') if isinstance(credential, dict) else None
    vm = str(proof.get('verificationMethod', '')) if isinstance(proof, dict) else ''

    def result(ok, reason):
        return {'ok': ok, 'reason': reason, 'fingerprint': fingerprint(credential) if isinstance(credential, dict) else None, 'verificationMethod': vm or None}

    if not isinstance(proof, dict) or proof.get('type') != 'DataIntegrityProof' or proof.get('cryptosuite') != 'eddsa-jcs-2022':
        return result(False, 'proof')
    key = None
    if isinstance(did_document, dict) and vm.split('#')[0] == did_document.get('id'):
        for method in did_document.get('verificationMethod') or []:
            if isinstance(method, dict) and method.get('id') == vm:
                key = public_key_from_multikey(method.get('publicKeyMultibase', ''))
    if key is None:
        return result(False, 'key_not_in_did')
    pv = str(proof.get('proofValue', ''))
    sig = _b58decode(pv[1:]) if pv.startswith('z') else None
    if sig is None or len(sig) != 64:
        return result(False, 'bad_signature_encoding')
    document = {k: v for k, v in credential.items() if k != 'proof'}
    config = {'@context': document.get('@context'), 'type': 'DataIntegrityProof', 'cryptosuite': 'eddsa-jcs-2022',
              'created': str(proof.get('created', '')), 'verificationMethod': vm, 'proofPurpose': 'assertionMethod'}
    data = hashlib.sha256(jcs(config).encode('utf-8')).digest() + hashlib.sha256(jcs(document).encode('utf-8')).digest()
    return result(True, 'ok') if _ed25519_verify(key, data, sig) else result(False, 'signature_mismatch')


def verify_webhook(secret: str, body, timestamp, signature: str, tolerance_seconds: int = 300, now: float = None) -> bool:
    """True only when the signature matches the raw body and the timestamp is within tolerance_seconds."""
    ts = str(timestamp or '')
    now = time.time() if now is None else now
    if not secret or not re.fullmatch(r'\d{1,12}', ts) or abs(now - int(ts)) > tolerance_seconds:
        return False
    raw = body if isinstance(body, (bytes, bytearray)) else str(body).encode('utf-8')
    expected = 'sha256=' + hmac.new(secret.encode('utf-8'), ts.encode() + b'.' + bytes(raw), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, str(signature or ''))


def verify_bytes(jsonld: bytes, did_document: dict) -> dict:
    """Verifies downloaded JSON-LD bytes: the signature, and that the bytes are exactly the canonical credential."""
    out = verify_credential(json.loads(jsonld.decode('utf-8')), did_document)
    out['bytesCanonical'] = hashlib.sha512(jsonld).hexdigest() == out['fingerprint']
    out['ok'] = out['ok'] and out['bytesCanonical']
    return out


def verify_constancia(number: str, base: str = 'https://hashcodcodespace.dev', timeout: float = 15) -> dict:
    if not re.fullmatch(r'HC-\d{4}-\d{6}', str(number)):
        raise ValueError('número de constancia no válido (HC-AAAA-NNNNNN)')
    root = base.rstrip('/')
    if not (root.startswith('https://') or re.fullmatch(r'http://(127\.0\.0\.1|localhost)(:\d+)?', root)):
        raise ValueError('base debe ser https://')

    def get(path):
        req = urllib.request.Request(root + path, headers={'User-Agent': 'hashcod-constancia-python/' + __version__})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()

    out = verify_bytes(get('/api/constancia/public/%s.jsonld' % number), json.loads(get('/.well-known/did.json')))
    out['number'] = number
    return out
