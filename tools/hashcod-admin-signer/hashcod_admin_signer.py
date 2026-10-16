#!/usr/bin/env python3
"""Hashcod admin signer (ML-DSA-87, FIPS 204). Runs on YOUR computer: the secret key never leaves it.

  keygen   creates publica.txt (put it in Railway as HASHCOD_ADMIN_PUBKEY_B64) and mi-clave-secreta.txt (keep it private, back it up)
  sign     signs the challenge text shown by the Admin tab (read from the clipboard) and puts the signature in the clipboard

Only needs: pip install pqcrypto
"""
import base64
import os
import subprocess
import sys
import time
from pathlib import Path

from pqcrypto.sign import ml_dsa_87 as mldsa

HERE = Path(__file__).resolve().parent
PUBLIC_FILE = HERE / "publica.txt"
SECRET_FILE = HERE / "mi-clave-secreta.txt"
PREFIX = "HASHCOD-ADMIN-V1|"          # the signer refuses any other text, so this key can never be tricked into signing something else
keygen_fn = getattr(mldsa, "generate_keypair", None) or mldsa.keygen


def fail(message):
    print("\nERROR: " + message)
    sys.exit(1)


def read_clipboard():
    if os.name == "nt":
        out = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Clipboard -Raw"], capture_output=True, text=True, encoding="utf-8")
        return (out.stdout or "").strip()
    for cmd in (["pbpaste"], ["xclip", "-selection", "clipboard", "-o"], ["wl-paste"]):
        try:
            return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout.strip()
        except (OSError, subprocess.CalledProcessError):
            continue
    return ""


def write_clipboard(text):
    cmds = [["clip"]] if os.name == "nt" else [["pbcopy"], ["xclip", "-selection", "clipboard"], ["wl-copy"]]
    for cmd in cmds:
        try:
            subprocess.run(cmd, input=text, text=True, check=True)
            return True
        except (OSError, subprocess.CalledProcessError):
            continue
    return False


def keygen():
    if SECRET_FILE.exists():
        fail("Ya existe mi-clave-secreta.txt. No la sobrescribo para no perder tu clave. Si de verdad quieres otra, mueve ese archivo a un lugar seguro primero.")
    pk, sk = keygen_fn()
    probe = b"HASHCOD-ADMIN-SELFTEST"
    sig = mldsa.sign(sk, probe)
    if mldsa.verify(pk, probe, sig) is False:
        fail("La prueba interna de firma fallo. Revisa la instalacion de pqcrypto.")
    SECRET_FILE.write_text(base64.b64encode(sk).decode("ascii") + "\n", encoding="ascii")
    PUBLIC_FILE.write_text(base64.b64encode(pk).decode("ascii") + "\n", encoding="ascii")
    print("Listo. Se crearon dos archivos en esta carpeta:")
    print("  publica.txt          -> su contenido va en Railway como HASHCOD_ADMIN_PUBKEY_B64 (no es secreto)")
    print("  mi-clave-secreta.txt -> SOLO en tu equipo. Haz una copia en un USB. Nunca la compartas.")


def sign(text=None):
    if not SECRET_FILE.exists():
        fail("No encuentro mi-clave-secreta.txt. Ejecuta primero 2-crear-claves.bat")
    challenge = (text if text is not None else read_clipboard()).strip()
    if not challenge.startswith(PREFIX) and text is None:
        print("El portapapeles no tiene el texto del reto (tiene " + str(len(challenge)) + " caracteres).")
        print("En la plataforma pulsa 'Copiar texto'. Si no se copia, selecciona el texto del reto con el raton y copialo.")
        try:
            challenge = input("\nPega aqui el texto del reto (empieza por HASHCOD-ADMIN-V1|) y pulsa Enter: ").strip()
        except EOFError:
            challenge = ""
    if not challenge.startswith(PREFIX) or "\n" in challenge or len(challenge) > 200:
        fail("Eso no es el texto del reto. Debe empezar por HASHCOD-ADMIN-V1| ; copialo de la ventana Admin de la plataforma.")
    parts = challenge.split("|")
    if len(parts) != 4 or not parts[3].isdigit():
        fail("El texto copiado no tiene el formato del reto de administrador.")
    left = int(parts[3]) - int(time.time())
    if left <= 0:
        fail("Ese reto ya caduco. Pide uno nuevo en la plataforma.")
    print("Reto:  " + challenge)
    print("Desde la IP " + parts[1] + " - caduca en " + str(left) + " s")
    sk = base64.b64decode(SECRET_FILE.read_text(encoding="ascii").strip(), validate=True)
    signature = base64.b64encode(mldsa.sign(sk, challenge.encode("utf-8"))).decode("ascii")
    if write_clipboard(signature):
        print("\nFirma copiada al portapapeles. Pegala en la plataforma y pulsa Entrar.")
    else:
        print("\nNo pude usar el portapapeles. Copia esta firma completa:\n\n" + signature)


def main():
    if len(sys.argv) not in (2, 3) or sys.argv[1] not in ("keygen", "sign"):
        fail('Uso: hashcod_admin_signer.py keygen | sign ["texto del reto"]   (sin texto, lo lee del portapapeles)')
    keygen() if sys.argv[1] == "keygen" else sign(sys.argv[2] if len(sys.argv) == 3 else None)


if __name__ == "__main__":
    main()
