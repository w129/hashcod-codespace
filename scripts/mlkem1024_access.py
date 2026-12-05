#!/usr/bin/env python3
"""ML-KEM-1024 (FIPS 203, Kyber-1024: nivel 5, como Dilithium-5) para la Entrega firmada (signed-intake-lib.php).

Mismo motor que scripts/mldsa87_access.py: pqcrypto (requirements-streamlit.txt). Entrada y salida en JSON por stdin/stdout;
ninguna clave se escribe en disco ni en un registro. Comandos:
  keygen-json                         -> {public_key_b64, secret_key_b64}
  encaps-json {public_key_b64}        -> {ciphertext_b64, shared_secret_b64}
  decaps-json {secret_key_b64, ciphertext_b64} -> {shared_secret_b64}
"""
import base64, json, sys
from pqcrypto.kem import ml_kem_1024 as _kem

PK, SK, CT, SS = _kem.PUBLIC_KEY_SIZE, _kem.SECRET_KEY_SIZE, _kem.CIPHERTEXT_SIZE, _kem.SHARED_SECRET_SIZE

def b64d(s, n):
    b = base64.b64decode(str(s).strip(), validate=True)
    if len(b) != n: raise ValueError("invalid length")
    return b

def b64e(b): return base64.b64encode(b).decode("ascii")

def run(cmd, req):
    if cmd == "keygen-json":
        pk, sk = _kem.keygen()
        return {"public_key_b64": b64e(pk), "secret_key_b64": b64e(sk)}
    if cmd == "encaps-json":
        ct, ss = _kem.encaps(b64d(req.get("public_key_b64", ""), PK))
        return {"ciphertext_b64": b64e(ct), "shared_secret_b64": b64e(ss)}
    if cmd == "decaps-json":
        ss = _kem.decaps(b64d(req.get("secret_key_b64", ""), SK), b64d(req.get("ciphertext_b64", ""), CT))
        return {"shared_secret_b64": b64e(ss)}
    raise ValueError("unknown command")

def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        raw = sys.stdin.read()
        req = json.loads(raw) if raw.strip() else {}
        out = run(cmd, req if isinstance(req, dict) else {})
        print(json.dumps({"ok": True, "algorithm": "ML-KEM-1024", **out}))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__}))
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
