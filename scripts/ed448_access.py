#!/usr/bin/env python3
import argparse, base64, json, sys
from cryptography.hazmat.primitives.asymmetric import ed448
from cryptography.hazmat.primitives import serialization
from cryptography.exceptions import InvalidSignature

PUBLIC_KEY_SIZE, SECRET_KEY_SIZE, SIGNATURE_SIZE = 57, 57, 114

def b64d(s, n):
    b = base64.b64decode(str(s).strip(), validate=True)
    if len(b) != n: raise ValueError("invalid length")
    return b

def cmd_keygen_json(_):
    try:
        sk = ed448.Ed448PrivateKey.generate()
        pk = sk.public_key()
        pk_raw = pk.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        sk_raw = sk.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
        print(json.dumps({
            "ok": True,
            "algorithm": "Ed448",
            "public_key_b64": base64.b64encode(pk_raw).decode("ascii"),
            "secret_key_b64": base64.b64encode(sk_raw).decode("ascii"),
            "public_key_bytes": len(pk_raw),
            "secret_key_bytes": len(sk_raw),
        }))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__}))
        return 2

def cmd_sign_json(_):
    try:
        req = json.loads(sys.stdin.read())
        sk_raw = b64d(req.get("secret_key_b64", ""), SECRET_KEY_SIZE)
        msg = str(req.get("message", "")).encode("utf-8")
        if not msg: raise ValueError("empty")
        sk = ed448.Ed448PrivateKey.from_private_bytes(sk_raw)
        sig = sk.sign(msg)
        print(json.dumps({
            "ok": True,
            "algorithm": "Ed448",
            "signature_b64": base64.b64encode(sig).decode("ascii"),
            "signature_bytes": len(sig),
        }))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__}))
        return 2

def cmd_verify(_):
    try:
        req = json.loads(sys.stdin.read())
        pk_raw = b64d(req.get("public_key_b64", ""), PUBLIC_KEY_SIZE)
        sig = b64d(req.get("signature_b64", ""), SIGNATURE_SIZE)
        msg = str(req.get("challenge", "")).encode("utf-8")
        if not msg: raise ValueError("empty")
        pk = ed448.Ed448PublicKey.from_public_bytes(pk_raw)
        try:
            pk.verify(sig, msg)
        except InvalidSignature:
            raise ValueError("bad signature")
        print(json.dumps({"ok": True, "algorithm": "Ed448"}))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__}))
        return 2

def main():
    p = argparse.ArgumentParser()
    s = p.add_subparsers(dest="cmd", required=True)
    pkg = s.add_parser("keygen-json"); pkg.set_defaults(fn=cmd_keygen_json)
    psj = s.add_parser("sign-json"); psj.set_defaults(fn=cmd_sign_json)
    pv = s.add_parser("verify-json"); pv.set_defaults(fn=cmd_verify)
    a = p.parse_args(); raise SystemExit(a.fn(a))
if __name__ == "__main__": main()
