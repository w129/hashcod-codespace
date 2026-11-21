"""OpencriptG · CipherLine — verificador independiente de CSG (solo biblioteca estándar).

Recalcula para cada trazo d_i = HMAC-SHA256(K_D, artID ‖ 0x00 ‖ version ‖ i), V̂_i, a_ik y φ_ik, vuelve a
muestrear P*(t) = P(t) + δ_i(t)·N̂(t), lo convierte en Bézier (Catmull-Rom) y compara con el SVG con tolerancia;
además recalcula las hojas SHA-256 y la raíz Merkle a partir de las formas canónicas.
"""
import hashlib
import hmac
import json
import math
import re
import struct
import sys


def stroke_hmac(kd, art, version, i):
    return hmac.new(kd, art.encode() + b"\x00" + struct.pack(">I", version) + struct.pack(">Q", i), hashlib.sha256).digest()


def v_hat(d, b):
    v = [b[j] * (1 + d[j]) / 257 for j in range(3)]
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


def phases(d):
    return [2 * math.pi * (d[3 + 2 * k] * 256 + d[4 + 2 * k]) / 65536 for k in range(3)]


def bez(cp, t):
    u = 1 - t
    return (u ** 3 * cp[0][0] + 3 * u * u * t * cp[1][0] + 3 * u * t * t * cp[2][0] + t ** 3 * cp[3][0],
            u ** 3 * cp[0][1] + 3 * u * u * t * cp[1][1] + 3 * u * t * t * cp[2][1] + t ** 3 * cp[3][1])


def bez_d(cp, t):
    u = 1 - t
    return tuple(3 * u * u * (cp[1][k] - cp[0][k]) + 6 * u * t * (cp[2][k] - cp[1][k]) + 3 * t * t * (cp[3][k] - cp[2][k]) for k in range(2))


def samples(cp, eps, a, phi, b):
    L, prev = 0.0, cp[0]
    for k in range(1, 17):
        p = bez(cp, k / 16)
        L += math.hypot(p[0] - prev[0], p[1] - prev[1])
        prev = p
    n = min(64, max(8, math.ceil(L / 3)))
    out = []
    for k in range(n + 1):
        t = k / n
        p, d = bez(cp, t), bez_d(cp, t)
        l = math.hypot(*d)
        nx, ny = (-d[1] / l, d[0] / l) if l > 1e-9 else (0.0, 1.0)
        s = math.sin(math.pi * t)
        dl = eps * s * s * sum(a[k2] * math.sin(2 * math.pi * b[k2] * t + phi[k2]) for k2 in range(3))
        out.append((p[0] + nx * dl, p[1] + ny * dl))
    return out


def path_numbers(p):
    nums = []
    for i in range(len(p) - 1):
        p0, p1, p2, p3 = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, len(p) - 1)]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        nums += [c1[0], c1[1], c2[0], c2[1], p2[0], p2[1]]
    return [p[0][0], p[0][1]] + nums


def merkle(leaves):
    if not leaves:
        return hashlib.sha256(b"").digest()
    lv = leaves
    while len(lv) > 1:
        nx = []
        for i in range(0, len(lv), 2):
            nx.append(lv[i] if i + 1 == len(lv) else hashlib.sha256(b"\x01" + lv[i] + lv[i + 1]).digest())
        lv = nx
    return lv[0]


def run(r):
    kd = bytes.fromhex(r["kd"])
    b, eps = r["bases"], r["eps"]
    hm = geo = 0
    max_err = 0.0
    for idx, s in enumerate(r["strokes"], 1):
        d = stroke_hmac(kd, r["artId"], r["version"], idx)
        if d.hex() == s["d"]:
            hm += 1
        v = v_hat(d, b)
        got = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", s["path"])]
        want = path_numbers(samples(s["cp"], eps, v, phases(d), b))
        if len(got) == len(want):
            e = max(abs(x - y) for x, y in zip(got, want))
            max_err = max(max_err, e)
            if e <= 0.0051:
                geo += 1
    leaves = [hashlib.sha256(b"\x00" + c.encode()).digest() for c in r["canon"]]
    return {"hmacOk": hm, "geometryOk": geo, "maxErr": max_err, "root": merkle(leaves).hex(), "n": len(r["strokes"])}


def selftest():
    # HMAC-SHA256, RFC 4231 caso 2
    assert hmac.new(b"Jefe", b"what do ya want for nothing?", hashlib.sha256).hexdigest().startswith("5bdcc146")
    v = v_hat(stroke_hmac(bytes(32), "A", 1, 1), [2, 4, 16])
    assert abs(sum(x * x for x in v) - 1) < 1e-12
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
