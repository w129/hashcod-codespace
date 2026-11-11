#!/usr/bin/env python3
"""Hashcod admin key backup: Shamir's secret sharing, 2 of 3 by default. Runs on YOUR computer, needs nothing but Python.

  split     reads mi-clave-secreta.txt and writes parte-1.txt, parte-2.txt, parte-3.txt
  combine   rebuilds mi-clave-secreta.txt from any 2 of them (put the files next to this script)
  selftest  checks the arithmetic

How it works. Every byte s of the secret becomes the constant term of a random polynomial of degree k-1 over the finite field
GF(2^8) (the field AES uses, modulo x^8 + x^4 + x^3 + x + 1):   f(x) = s + a1·x + … + a(k-1)·x^(k-1).
Part number i holds f(i). Any k parts determine the polynomial (Lagrange interpolation at x = 0 gives s back); any k-1 parts are
consistent with EVERY possible secret, so one part alone tells an attacker nothing — not "hard to break", but no information at all.
Keep each part in a different place (a USB drive, a printed sheet, a safe). Losing one does not lock you out; stealing one is useless.
"""
import base64
import hashlib
import secrets
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SECRET_FILE = HERE / "mi-clave-secreta.txt"
PREFIX = "HASHCOD-SHAMIR1"

# ---- GF(2^8): exponent and logarithm tables for the generator 3
EXP, LOG = [0] * 510, [0] * 256
_x = 1
for _i in range(255):
    EXP[_i] = _x
    LOG[_x] = _i
    _x ^= (_x << 1) ^ (0x11B if _x & 0x80 else 0)   # multiply by 3 = x·2 + x, reduced modulo the AES polynomial
    _x &= 0xFF
for _i in range(255, 510):
    EXP[_i] = EXP[_i - 255]


def mul(a, b):
    return 0 if a == 0 or b == 0 else EXP[LOG[a] + LOG[b]]


def div(a, b):
    if b == 0:
        raise ZeroDivisionError
    return 0 if a == 0 else EXP[LOG[a] + 255 - LOG[b]]


def evaluate(coefficients, x):
    """Horner's rule: coefficients[0] is the constant term (the secret byte)."""
    y = 0
    for c in reversed(coefficients):
        y = mul(y, x) ^ c
    return y


def split_bytes(secret, k=2, n=3):
    if not 2 <= k <= n <= 255:
        raise ValueError("2 <= k <= n <= 255")
    shares = [bytearray() for _ in range(n)]
    for byte in secret:
        poly = [byte] + [secrets.randbelow(256) for _ in range(k - 1)]
        for i in range(n):
            shares[i].append(evaluate(poly, i + 1))
    return [(i + 1, bytes(s)) for i, s in enumerate(shares)]


def combine_bytes(shares):
    """Lagrange interpolation at x = 0 over GF(2^8). shares: [(x, bytes), …] with distinct x."""
    xs = [x for x, _ in shares]
    if len(set(xs)) != len(xs) or any(not 1 <= x <= 255 for x in xs):
        raise ValueError("partes repetidas o no válidas")
    length = len(shares[0][1])
    if any(len(data) != length for _, data in shares):
        raise ValueError("las partes no son de la misma clave")
    weights = []
    for i, xi in enumerate(xs):
        w = 1
        for j, xj in enumerate(xs):
            if i != j:
                w = mul(w, div(xj, xi ^ xj))     # in characteristic 2, 0 - xj = xj and xi - xj = xi XOR xj
        weights.append(w)
    out = bytearray(length)
    for pos in range(length):
        acc = 0
        for w, (_, data) in zip(weights, shares):
            acc ^= mul(w, data[pos])
        out[pos] = acc
    return bytes(out)


def encode_share(x, data, k, n, check):
    return f"{PREFIX}.{k}.{n}.{x}.{check}.{base64.b64encode(data).decode()}"


def decode_share(text):
    parts = text.strip().split(".")
    if len(parts) != 6 or parts[0] != PREFIX:
        raise ValueError("no es una parte de clave Hashcod")
    return {"k": int(parts[1]), "n": int(parts[2]), "x": int(parts[3]), "check": parts[4], "data": base64.b64decode(parts[5], validate=True)}


def fingerprint(secret):
    return hashlib.sha256(b"hashcod-shamir-check|" + secret).hexdigest()[:16]


def fail(message):
    print("\nERROR: " + message)
    sys.exit(1)


def cmd_split(source=SECRET_FILE, folder=HERE, k=2, n=3):
    source = Path(source)
    if not source.exists():
        fail(f"No encuentro {source.name}.")
    secret = source.read_text(encoding="utf-8").strip().encode("utf-8")
    if len(secret) < 32:
        fail("Ese archivo no parece una clave.")
    names = []
    for x, data in split_bytes(secret, k, n):
        target = Path(folder) / f"parte-{x}.txt"
        if target.exists():
            fail(f"Ya existe {target.name}. Muévela antes para no mezclar partes de claves distintas.")
        target.write_text(encode_share(x, data, k, n, fingerprint(secret)) + "\n", encoding="utf-8")
        names.append(target.name)
    # prove right now that every pair really rebuilds the key
    loaded = [decode_share((Path(folder) / name).read_text(encoding="utf-8")) for name in names]
    for i in range(n):
        for j in range(i + 1, n):
            if k == 2 and combine_bytes([(loaded[i]["x"], loaded[i]["data"]), (loaded[j]["x"], loaded[j]["data"])]) != secret:
                fail("La comprobación falló. No uses estas partes.")
    print(f"\nListo: {', '.join(names)}")
    print(f"Con {k} de las {n} partes se recupera la clave; con menos no se obtiene nada.")
    print("Guarda cada una en un lugar distinto (USB, papel, caja fuerte). No las dejes juntas ni junto a este equipo.")


def cmd_combine(folder=HERE, target=SECRET_FILE):
    files = sorted(Path(folder).glob("parte-*.txt"))
    if len(files) < 2:
        fail("Pon al menos 2 archivos parte-N.txt junto a este programa.")
    try:
        shares = [decode_share(f.read_text(encoding="utf-8")) for f in files]
    except Exception as error:   # noqa: BLE001 - any malformed part gets the same answer
        fail(f"Una de las partes no es válida ({error}).")
    k = shares[0]["k"]
    if any(s["k"] != k or s["check"] != shares[0]["check"] for s in shares):
        fail("Esas partes no pertenecen a la misma clave.")
    if len(shares) < k:
        fail(f"Hacen falta {k} partes y solo hay {len(shares)}.")
    secret = combine_bytes([(s["x"], s["data"]) for s in shares[:k]])
    if fingerprint(secret) != shares[0]["check"]:
        fail("Las partes no reconstruyen la clave (alguna está dañada).")
    target = Path(target)
    if target.exists():
        fail(f"Ya existe {target.name}. No la sobrescribo: muévela primero.")
    target.write_text(secret.decode("utf-8") + "\n", encoding="utf-8")
    print(f"\nClave recuperada en {target.name}. Comprueba que firma y vuelve a guardar las partes por separado.")


def selftest():
    assert all(mul(a, div(1, a)) == 1 for a in range(1, 256)), "inverses"
    assert mul(0x57, 0x83) == 0xC1, "the AES field (FIPS 197 example)"
    for k, n in ((2, 3), (3, 5), (5, 7)):
        secret = secrets.token_bytes(257)
        shares = split_bytes(secret, k, n)
        assert combine_bytes(shares[:k]) == secret and combine_bytes(shares[-k:]) == secret and combine_bytes(shares[::-1][:k]) == secret
        assert combine_bytes(shares[: k - 1] + [shares[k - 1]]) == secret
        if k > 2:
            assert combine_bytes(shares[: k - 1]) != secret, "k-1 parts must not rebuild it"
    # one part of a 2-of-3 split is uniformly random: every byte value appears for a fixed secret byte
    seen = {split_bytes(b"\x2a", 2, 3)[0][1][0] for _ in range(6000)}
    assert len(seen) == 256, "a single part leaks nothing"
    print("OK shamir: GF(2^8) arithmetic, 2-of-3 / 3-of-5 / 5-of-7 recombination, k-1 parts insufficient, single part uniform")


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "split":
        cmd_split(*(sys.argv[2:4]))
    elif command == "combine":
        cmd_combine(*(sys.argv[2:4]))
    elif command == "selftest":
        selftest()
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
