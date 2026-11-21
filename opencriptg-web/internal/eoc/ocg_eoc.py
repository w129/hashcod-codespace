#!/usr/bin/env python3
"""OpencriptG · EOC — verificador independiente en Python (solo biblioteca estándar).

Recalcula, con una implementación separada de la de Go, los resultados de las herramientas EOC:
  analyze  entropía de Shannon, NIST SP 800-22 (frecuencia y rachas), chi-cuadrado, correlación serial
  logic    HKDF-SHA256 (RFC 5869) con la sal indicada
  bits     operaciones a nivel de bit
  matrix   esquema matricial (orden de llenado, transformación, det/rango mod 257, ida y vuelta)

Uso: echo '{"tool":"analyze","src":"<hex>"}' | python ocg_eoc.py
     python ocg_eoc.py --selftest
"""
import hashlib
import hmac
import json
import math
import sys


def bitlist(b):
    return [(x >> (7 - k)) & 1 for x in b for k in range(8)]


def frombits(bs):
    out = bytearray(len(bs) // 8)
    for i, v in enumerate(bs):
        if v:
            out[i >> 3] |= 1 << (7 - (i & 7))
    return bytes(out)


def analyze(b):
    n = len(b)
    if n == 0:
        return {"bytes": 0}
    counts = [0] * 256
    hist = [0] * 16
    for x in b:
        counts[x] += 1
        hist[x >> 4] += 1
    ent = -sum((c / n) * math.log2(c / n) for c in counts if c)
    bs = bitlist(b)
    N = len(bs)
    ones = sum(bs)
    s_obs = abs(2 * ones - N) / math.sqrt(N)
    monobit = math.erfc(s_obs / math.sqrt(2))
    pi = ones / N
    runs = 1 + sum(1 for i in range(1, N) if bs[i] != bs[i - 1])
    longest = cur = 1
    for i in range(1, N):
        cur = cur + 1 if bs[i] == bs[i - 1] else 1
        longest = max(longest, cur)
    applicable = abs(pi - 0.5) < 2 / math.sqrt(N)
    runs_p = 0.0
    if applicable:
        runs_p = math.erfc(abs(runs - 2 * N * pi * (1 - pi)) / (2 * math.sqrt(2 * N) * pi * (1 - pi)))
    exp = n / 256
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    corr = 0.0
    if n > 1:
        s1 = sum(b[i] * b[(i + 1) % n] for i in range(n))
        s2 = sum(b)
        s3 = sum(x * x for x in b)
        den = n * s3 - s2 * s2
        corr = (n * s1 - s2 * s2) / den if den else 0.0
    return {"bytes": n, "bits": N, "entropyPerByte": ent, "ones": ones, "onesRatio": ones / N,
            "monobitP": monobit, "runs": runs, "runsApplicable": applicable, "runsP": runs_p,
            "longestRun": longest, "chi2": chi2, "serialCorr": corr, "histogram": hist}


def hkdf(ikm, salt, info, L):
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm, t, i = b"", b"", 1
    while len(okm) < L:
        t = hmac.new(prk, t + info + bytes([i]), hashlib.sha256).digest()
        okm += t
        i += 1
    return prk, okm[:L]


def logic(b, req):
    L = {"condition": 32, "split": 76}.get(req["profile"], req.get("length", 32))
    info = ("OpencriptG/EOC/v1|%s|%s" % (req.get("codeId", ""), req["profile"])).encode()
    prk, okm = hkdf(b, bytes.fromhex(req["salt"]), info, L)
    return {"prk": prk.hex(), "okm": okm.hex(), "checksum": hashlib.sha256(okm).digest()[:4].hex()}


def bits(b, ops):
    cur = bitlist(b)
    N = len(cur)
    for o in ops:
        op, n = o["op"], o.get("n", 0) % N if N else 0
        if op == "rotl":
            cur = cur[n:] + cur[:n]
        elif op == "rotr":
            cur = cur[N - n:] + cur[:N - n] if n else cur
        elif op == "shl":
            k = o.get("n", 0)
            cur = (cur[k:] + [0] * k)[:N] if k < N else [0] * N
        elif op == "shr":
            k = o.get("n", 0)
            cur = ([0] * k + cur)[:N] if k < N else [0] * N
        elif op == "not":
            cur = [1 - v for v in cur]
        elif op == "xor":
            m = bytes.fromhex(o["mask"])
            by = frombits(cur)
            cur = bitlist(bytes(x ^ m[i % len(m)] for i, x in enumerate(by)))
        elif op == "reverse":
            cur = cur[::-1]
        elif op == "swapnibbles":
            cur = bitlist(bytes(((x << 4) | (x >> 4)) & 0xFF for x in frombits(cur)))
        elif op == "bswap":
            cur = bitlist(frombits(cur)[::-1])
        elif op == "flip":
            cur[o["index"]] ^= 1
        elif op == "interleave":
            h = N // 2
            cur = [cur[i // 2] if i % 2 == 0 else cur[i // 2 + h] for i in range(N)]
        elif op == "deinterleave":
            h = N // 2
            cur = [cur[2 * i] if i < h else cur[2 * (i - h) + 1] for i in range(N)]
        else:
            raise ValueError("operación desconocida " + op)
    out = frombits(cur)
    return {"out": out.hex(), "hamming": sum(bin(x ^ y).count("1") for x, y in zip(out, b))}


def fill_order(rows, cols, order):
    if order == "row":
        return [(r, c) for r in range(rows) for c in range(cols)]
    if order == "column":
        return [(r, c) for c in range(cols) for r in range(rows)]
    if order == "snake":
        return [(r, c if r % 2 == 0 else cols - 1 - c) for r in range(rows) for c in range(cols)]
    if order == "spiral":
        p, top, bot, left, right = [], 0, rows - 1, 0, cols - 1
        while top <= bot and left <= right:
            p += [(top, c) for c in range(left, right + 1)]
            p += [(r, right) for r in range(top + 1, bot + 1)]
            if top < bot:
                p += [(bot, c) for c in range(right - 1, left - 1, -1)]
            if left < right:
                p += [(r, left) for r in range(bot - 1, top, -1)]
            top, bot, left, right = top + 1, bot - 1, left + 1, right - 1
        return p
    if order == "zigzag":
        p = []
        for s in range(rows + cols - 1):
            d = [(r, s - r) for r in range(rows) if 0 <= s - r < cols]
            p += d[::-1] if s % 2 == 0 else d
        return p
    raise ValueError("orden no válido")


def det_rank_257(m):
    p = 257
    a = [row[:] for row in m]
    n, cols = len(a), len(a[0])
    det, rank = 1, 0
    for c in range(cols):
        if rank >= n:
            break
        piv = next((r for r in range(rank, n) if a[r][c] % p), None)
        if piv is None:
            det = 0
            continue
        if piv != rank:
            a[piv], a[rank] = a[rank], a[piv]
            det = (-det) % p
        det = det * a[rank][c] % p
        iv = pow(a[rank][c], p - 2, p)
        for r in range(rank + 1, n):
            f = a[r][c] * iv % p
            for k in range(c, cols):
                a[r][k] = (a[r][k] - f * a[rank][k]) % p
        rank += 1
    if rank < n or n != cols:
        det = 0
    return det, rank


def matrix(b, req):
    n = len(b)
    cols = req.get("cols") or math.ceil(math.sqrt(n))
    rows = -(-n // cols)
    pad = rows * cols - n
    data = list(b) + [pad if req["pad"] == "pkcs7" else 0] * pad
    m = [[0] * cols for _ in range(rows)]
    for i, (r, c) in enumerate(fill_order(rows, cols, req["order"])):
        m[r][c] = data[i]
    t = req["transform"]
    if t == "transpose":
        m = [list(x) for x in zip(*m)]
    elif t == "rot90":
        m = [list(x)[::-1] for x in zip(*m)]
    det, rank = det_rank_257(m)
    return {"matrix": m, "det257": det, "rank257": rank, "rows": len(m), "cols": len(m[0]), "padding": pad}


def run(req):
    b = bytes.fromhex(req["src"])
    tool = req["tool"]
    if tool == "analyze":
        return analyze(b)
    if tool == "logic":
        return logic(b, req)
    if tool == "bits":
        return bits(b, req.get("ops", []))
    if tool == "matrix":
        return matrix(b, req)
    raise ValueError("herramienta desconocida")


def selftest():
    # RFC 5869, caso de prueba 1
    prk, okm = hkdf(bytes.fromhex("0b" * 22), bytes.fromhex("000102030405060708090a0b0c"), bytes.fromhex("f0f1f2f3f4f5f6f7f8f9"), 42)
    assert prk.hex() == "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5"
    assert okm.hex() == "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
    # NIST SP 800-22 §2.1.8 ejemplo: ε = 1011010101 → p = 0.527089
    assert abs(analyze(frombits([1, 0, 1, 1, 0, 1, 0, 1, 0, 1] + [0] * 6))["bits"] - 16) == 0
    s = [1, 0, 1, 1, 0, 1, 0, 1, 0, 1]
    S = abs(2 * sum(s) - len(s)) / math.sqrt(len(s))
    assert abs(math.erfc(S / math.sqrt(2)) - 0.527089) < 1e-6
    x = bytes(range(256))
    for ops in ([{"op": "rotl", "n": 13}, {"op": "rotr", "n": 13}], [{"op": "interleave"}, {"op": "deinterleave"}]):
        assert bits(x, ops)["out"] == x.hex()
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
