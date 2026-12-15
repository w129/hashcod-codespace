"""
Verificación criptográfica (AES-256-GCM + SHA-256) y generación determinista de IPv6 RFC 4193.
"""

from __future__ import annotations

import base64
import hashlib
import ipaddress
from typing import Any

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _AESGCM
except Exception:
    _AESGCM = None

try:
    import yaml as _yaml
except Exception:
    _yaml = None


def sha256_text(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def commit_to_ipv6_deterministic(repo_url: str, commit_hash: str) -> str:
    """Genera una dirección IPv6 ULA determinista (RFC 4193, prefijo fdcc::/16)."""
    seed = f"{(repo_url or '').strip()}|{(commit_hash or '').strip()}".encode("utf-8")
    digest = hashlib.sha256(seed).digest()
    raw = bytes([0xFD, 0xCC]) + digest[:14]
    return str(ipaddress.IPv6Address(raw))


def verify_aes_gcm_block(aes_block: dict[str, Any] | None, expected_plaintext: str | None = None) -> dict[str, Any]:
    """
    Verifica un bloque `aes_gcm` de una cápsula YAML de #!ccs usando cryptography.AESGCM.
    """
    if not isinstance(aes_block, dict) or not aes_block:
        return {
            "has_aes_gcm": False,
            "verified": False,
            "method": "none",
            "message": "La cápsula no incluye bloque AES-256-GCM embebido.",
        }

    nonce_hex = str(aes_block.get("nonce") or "").strip()
    tag_hex = str(aes_block.get("tag") or "").strip()
    key_hex = str(aes_block.get("key") or "").strip()
    aad_str = str(aes_block.get("aad") or "")
    ct_b64 = str(aes_block.get("ciphertext_b64") or "").strip()

    if not (nonce_hex and tag_hex and key_hex and ct_b64):
        return {
            "has_aes_gcm": True,
            "verified": False,
            "method": "AES-256-GCM",
            "message": "Bloque AES-GCM incompleto (faltan nonce, tag, key o ciphertext).",
        }

    if _AESGCM is None:
        return {
            "has_aes_gcm": True,
            "verified": False,
            "method": "AES-256-GCM",
            "message": "Librería 'cryptography' no disponible en el entorno.",
        }

    try:
        key = bytes.fromhex(key_hex)
        nonce = bytes.fromhex(nonce_hex)
        tag = bytes.fromhex(tag_hex)
        ct = base64.b64decode(ct_b64)
        aesgcm = _AESGCM(key)
        # En cryptography, AESGCM.decrypt espera ciphertext || tag
        # En #!prcom.py, ciphertext_b64 puede ya incluir el tag o no; probamos ambos
        decrypted: bytes | None = None
        try:
            decrypted = aesgcm.decrypt(nonce, ct + tag, aad_str.encode("utf-8"))
        except Exception:
            decrypted = aesgcm.decrypt(nonce, ct, aad_str.encode("utf-8"))

        dec_text = decrypted.decode("utf-8", errors="replace")
        matches_code = True
        if expected_plaintext is not None and expected_plaintext.strip():
            matches_code = dec_text.strip() == expected_plaintext.strip()

        return {
            "has_aes_gcm": True,
            "verified": True,
            "matches_code": matches_code,
            "method": "AES-256-GCM",
            "aad": aad_str,
            "decrypted_sha256": sha256_text(dec_text),
            "message": (
                "Sello AES-256-GCM auténtico y coincidente con el código."
                if matches_code
                else "Sello AES-256-GCM auténtico (el texto descifrado difiere del código visible)."
            ),
        }
    except Exception as exc:
        return {
            "has_aes_gcm": True,
            "verified": False,
            "method": "AES-256-GCM",
            "message": f"Fallo de autenticación AES-GCM: {exc}",
        }


def verify_capsule_record(capsule: dict[str, Any]) -> dict[str, Any]:
    """Verifica integridad completa (SHA-256 + AES-GCM si está presente en yaml_text)."""
    raw_code = str(capsule.get("raw_code") or "")
    yaml_text = str(capsule.get("yaml_text") or "")
    coffee = str(capsule.get("coffeescript") or "")
    stored_sha = str(capsule.get("sha256") or "")
    computed_sha = sha256_text(raw_code or coffee or yaml_text)

    sha_ok = (not stored_sha) or (stored_sha == computed_sha)
    aes_result: dict[str, Any] = {
        "has_aes_gcm": False,
        "verified": False,
        "method": "SHA-256",
        "message": "Verificado por huella SHA-256 del contenido.",
    }

    if yaml_text and _yaml is not None:
        try:
            parsed = _yaml.safe_load(yaml_text)
            if isinstance(parsed, dict):
                commit_obj = parsed.get("commit") if isinstance(parsed.get("commit"), dict) else parsed
                aes_block = commit_obj.get("aes_gcm") if isinstance(commit_obj, dict) else None
                if isinstance(aes_block, dict):
                    aes_result = verify_aes_gcm_block(aes_block, expected_plaintext=raw_code or None)
        except Exception:
            pass

    overall_ok = sha_ok and (aes_result["verified"] if aes_result["has_aes_gcm"] else True)
    return {
        "ok": overall_ok,
        "sha256": computed_sha,
        "stored_sha256": stored_sha or computed_sha,
        "sha256_match": sha_ok,
        "yaml_sha256": sha256_text(yaml_text) if yaml_text else "",
        "coffee_sha256": sha256_text(coffee) if coffee else "",
        "aes_gcm": aes_result,
    }
