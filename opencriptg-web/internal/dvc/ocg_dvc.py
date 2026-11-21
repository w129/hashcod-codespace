#!/usr/bin/env python3
"""OpencriptG · DVC — verificador independiente en Python (solo biblioteca estándar).

Recalcula la secuencia n_i, los vectores û(n_i) = (a,0,n)/√(a²+n²), v̂(n_i) = (0,b,n)/√(b²+n²),
la huella DVC-FP/1, la huella exacta (bits IEEE-754) y la raíz de Merkle.

Uso: echo '{"src":"<hex>","seg":"byte","a":2,"b":4}' | python ocg_dvc.py
     python ocg_dvc.py --selftest
"""
import base64
import hashlib
import json
import math
import struct
import sys

PROTOCOL = "DVC-FP/1"


def segment(src, seg):
    if seg == "byte":
        return [float(b) for b in src], 0
    if seg == "nibble":
        return [float(x) for b in src for x in (b >> 4, b & 15)], 0
    w = {"word16": 2, "word32": 4}[seg]
    pad = (-len(src)) % w
    data = src + bytes(pad)
    return [float(int.from_bytes(data[i:i + w], "big")) for i in range(0, len(data), w)], pad


def basis(n, a, b):
    ra = math.sqrt(a * a + n * n)
    rb = math.sqrt(b * b + n * n)
    return [a / ra, n / ra, b / rb, n / rb]


def q(x):
    return -int(math.floor(-x * 1e12 + 0.5)) if x < 0 else int(math.floor(x * 1e12 + 0.5))


def m(x):
    return int(math.floor(x * 1e6 + 0.5))


def merkle(level):
    if not level:
        return hashlib.sha256(b"").digest()
    while len(level) > 1:
        nxt = []
        for i in range(0, len(level), 2):
            if i + 1 == len(level):
                nxt.append(level[i])
            else:
                nxt.append(hashlib.sha256(b"\x01" + level[i] + level[i + 1]).digest())
        level = nxt
    return level[0]


def fingerprint(src, seg, a, b, values, vec):
    hd = "%s\nseg=%s\na=%d\nb=%d\ncount=%d\nsrc=%s\n" % (PROTOCOL, seg, m(a), m(b), len(values), hashlib.sha256(src).hexdigest())
    h = hashlib.sha256(hd.encode())
    leaves = []
    for i, n in enumerate(values):
        c = vec[4 * i:4 * i + 4]
        r = struct.pack(">IQqqqq", i, int(n), q(c[0]), q(c[1]), q(c[2]), q(c[3]))
        h.update(r)
        leaves.append(hashlib.sha256(b"\x00" + r).digest())
    digest = h.digest()
    e = hashlib.sha256(b"DVC-EXACT/1" + b"".join(struct.pack(">d", x) for x in vec))
    s = base64.b32encode(digest[:15]).decode()
    return {"id": "DVC1-" + "-".join(s[i:i + 4] for i in range(0, len(s), 4)), "sha256": digest.hex(),
            "exact": e.hexdigest(), "merkle": merkle(leaves).hex()}


def run(req):
    src = bytes.fromhex(req["src"])
    a, b = float(req["a"]), float(req["b"])
    values, pad = segment(src, req["seg"])
    vec = [c for n in values for c in basis(n, a, b)]
    out = fingerprint(src, req["seg"], a, b, values, vec)
    out.update({"count": len(values), "padding": pad})
    return out


def selftest():
    v = basis(0.0, 2.0, 4.0)
    assert v == [1.0, 0.0, 1.0, 0.0]
    assert basis(2.0, 2.0, 4.0)[0] == 2.0 / math.sqrt(8.0)
    for n in range(256):
        c = basis(float(n), 2.0, 4.0)
        assert abs(math.hypot(c[0], c[1]) - 1) < 1e-15 and abs(2 * c[1] / c[0] - n) < 1e-9
    assert segment(b"\xab\xcd\xef", "word16") == ([float(0xabcd), float(0xef00)], 1)
    assert run({"src": "00ff", "seg": "byte", "a": 2, "b": 4})["id"].startswith("DVC1-")
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
