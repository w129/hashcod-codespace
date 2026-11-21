#!/usr/bin/env python3
"""OpencriptG · CEV — verificador independiente en Python (solo biblioteca estándar).

Recalcula lo que no es secreto de presentar al usuario y compara con Go:
  hkdf      K = HKDF-SHA256(ikm, salt, info, L) → huella HMAC(K, "CEV/1|key-fingerprint")[0..8]
  analysis  B = HMAC_{K_A}(A‖N‖C‖T) ‖ HMAC_{K_A}(A‖N‖C‖T‖u32be(k)) …
  geometry  J, g = JᵀJ, det, autovalores (Jacobi), κ₂, ds², û, v̂, ángulos, Laplace-Beltrami
  spectrum  P_k = |Z_k|²/N en las frecuencias pedidas (DFT directa)
  stats     H, H_max, media, χ², R(ℓ)
Python no implementa AES-GCM en su biblioteca estándar; el cifrado lo verifican Go, Rust y Web Crypto.

Uso: echo '{"tool":"...", ...}' | python ocg_cev.py      ·      python ocg_cev.py --selftest
"""
import hashlib
import hmac
import json
import math
import sys


def hkdf(ikm, salt, info, L):
    prk = hmac.new(salt or bytes(32), ikm, hashlib.sha256).digest()
    okm, t, i = b"", b"", 1
    while len(okm) < L:
        t = hmac.new(prk, t + info + bytes([i]), hashlib.sha256).digest()
        okm += t
        i += 1
    return okm[:L]


def key_fp(k):
    return hmac.new(k, b"CEV/1|key-fingerprint", hashlib.sha256).digest()[:8].hex()


def analysis_bytes(ka, msg, n):
    out, k = hmac.new(ka, msg, hashlib.sha256).digest(), 1
    while len(out) < n:
        out += hmac.new(ka, msg + k.to_bytes(4, "big"), hashlib.sha256).digest()
        k += 1
    return out[:n]


def eta(n):
    return 16 * n / 255


def jac(e, u, v):
    return [[2.0, 0.0, 0.0], [0.0, 4.0, 0.0], [e * v, e * u, 16.0]]


def T(a):
    return [[a[j][i] for j in range(3)] for i in range(3)]


def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def det(a):
    return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
            + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))


def inv(a):
    d = det(a)
    return [[(a[(j + 1) % 3][(i + 1) % 3] * a[(j + 2) % 3][(i + 2) % 3] - a[(j + 1) % 3][(i + 2) % 3] * a[(j + 2) % 3][(i + 1) % 3]) / d
             for j in range(3)] for i in range(3)]


def sym_eig(a):
    a = [row[:] for row in a]
    for _ in range(60):
        off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2
        if off < 1e-30 * (a[0][0] ** 2 + a[1][1] ** 2 + a[2][2] ** 2 + 1e-300):
            break
        for p in range(2):
            for q in range(p + 1, 3):
                if a[p][q] == 0:
                    continue
                theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
                t = 1 / (abs(theta) + math.sqrt(theta * theta + 1))
                if theta < 0:
                    t = -t
                c = 1 / math.sqrt(t * t + 1)
                s = t * c
                for k in range(3):
                    akp, akq = a[k][p], a[k][q]
                    a[k][p], a[k][q] = c * akp - s * akq, s * akp + c * akq
                for k in range(3):
                    apk, aqk = a[p][k], a[q][k]
                    a[p][k], a[q][k] = c * apk - s * aqk, s * apk + c * aqk
    return sorted([a[0][0], a[1][1], a[2][2]])


def field(name, e, q):
    x, y, z = 2 * q[0], 4 * q[1], 16 * q[2] + e * q[0] * q[1]
    return [x, y, z, x * x + y * y + z * z][name]


def laplace(name, e, q, h=1e-3):
    def sqrt_det(p):
        j = jac(e, p[0], p[1])
        return math.sqrt(det(mul(T(j), j)))

    def flux(p, a):
        j = jac(e, p[0], p[1])
        gi = inv(mul(T(j), j))
        s = 0.0
        for b in range(3):
            pp, pm = list(p), list(p)
            pp[b] += h
            pm[b] -= h
            s += gi[a][b] * (field(name, e, pp) - field(name, e, pm)) / (2 * h)
        return sqrt_det(p) * s

    div = 0.0
    for a in range(3):
        qp, qm = list(q), list(q)
        qp[a] += h
        qm[a] -= h
        div += (flux(qp, a) - flux(qm, a)) / (2 * h)
    return div / sqrt_det(q)


def angle(a, b):
    return math.degrees(math.acos(max(-1.0, min(1.0, sum(x * y for x, y in zip(a, b))))))


def geometry(n, q, dq):
    e = eta(n)
    j = jac(e, q[0], q[1])
    g = mul(T(j), j)
    ev = sym_eig(g)
    ds2 = sum(dq[a] * g[a][b] * dq[b] for a in range(3) for b in range(3))
    ru, rv = math.sqrt(4 + e * e * q[1] * q[1]), math.sqrt(16 + e * e * q[0] * q[0])
    u, v, w = [2 / ru, 0.0, e * q[1] / ru], [0.0, 4 / rv, e * q[0] / rv], [0.0, 0.0, 1.0]
    return ([e] + [x for r in j for x in r] + [x for r in g for x in r] + [det(j), det(g)] + ev + [math.sqrt(ev[2] / ev[0]), ds2]
            + u + v + [angle(u, v), angle(u, w), angle(v, w)] + [laplace(f, e, q) for f in range(4)])


def spectrum(b, ks):
    N = len(b)
    zr = [math.cos(2 * math.pi * x / 256) for x in b]
    zi = [math.sin(2 * math.pi * x / 256) for x in b]
    cs = [math.cos(2 * math.pi * m / N) for m in range(N)]
    sn = [math.sin(2 * math.pi * m / N) for m in range(N)]
    out = []
    for k in ks:
        re = im = 0.0
        for j in range(N):
            m = (j * k) % N
            re += zr[j] * cs[m] + zi[j] * sn[m]
            im += zi[j] * cs[m] - zr[j] * sn[m]
        out.append((re * re + im * im) / N)
    return out


def stats(b, max_lag):
    N = len(b)
    mean = sum(b) / N
    counts = [0] * 256
    for x in b:
        counts[x] += 1
    H = -sum((c / N) * math.log2(c / N) for c in counts if c)
    e = N / 256
    chi = sum((c - e) ** 2 / e for c in counts)
    R = [sum((b[j] - mean) * (b[j + l] - mean) for j in range(N - l)) / (N - l) for l in range(min(max_lag, N // 2) + 1)]
    return [H, math.log2(min(256, N)), mean, chi] + R


def run(r):
    t = r["tool"]
    if t == "hkdf":
        k = hkdf(bytes.fromhex(r["ikm"]), bytes.fromhex(r["salt"]), r["info"].encode(), 32)
        return {"fp": key_fp(k)}
    b = analysis_bytes(bytes.fromhex(r["ka"]), bytes.fromhex(r["msg"]), int(r["n"]))
    out = {"b": b.hex()}
    if "j" in r:
        out["geometry"] = geometry(b[int(r["j"])], r["q"], r["dq"])
    if "ks" in r:
        out["spectrum"] = spectrum(b, r["ks"])
    if "maxLag" in r:
        out["stats"] = stats(b, int(r["maxLag"]))
    return out


def selftest():
    okm = hkdf(bytes([11] * 22), bytes.fromhex("000102030405060708090a0b0c"), bytes.fromhex("f0f1f2f3f4f5f6f7f8f9"), 42)
    assert okm.hex() == "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
    g = geometry(77, [0.3, -2.0, 5.0], [0.01, -0.02, 0.005])
    assert abs(g[19] - 128) < 1e-12 and abs(g[38] - 6) < 1e-5 and max(abs(x) for x in g[35:38]) < 1e-5
    b = bytes((i * 2654435761 >> 24) & 255 for i in range(64))
    assert abs(sum(spectrum(b, range(64))) - 64) < 1e-8
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
