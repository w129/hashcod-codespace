"""OpencriptG · In Attack Done — verificador independiente (solo biblioteca estándar).

Reimplementa AES-256 (FIPS-197) desde cero, HKDF-SHA256 (RFC 5869), la construcción Even–Mansour
E_i(x) = P(x ⊕ K1_i) ⊕ K2_i, el cálculo (SAC, Walsh–Hadamard, DDT) y el ataque de 16 bits,
para comparar resultado a resultado con el motor Go.
"""
import hashlib
import hmac
import json
import sys

SALT = b"OpencriptG/IAD/v1"
PLABEL = b"OpencriptG/IAD/P/v1"
N = 16

# ── AES (FIPS-197) ──
def _xt(a):
    a <<= 1
    return (a ^ 0x11B) & 0xFF if a & 0x100 else a


def _mul(a, b):
    r = 0
    while b:
        if b & 1:
            r ^= a
        a = _xt(a)
        b >>= 1
    return r


def _sbox():
    s = [0] * 256
    for x in range(256):
        inv = 0 if x == 0 else next(y for y in range(1, 256) if _mul(x, y) == 1)
        b = inv
        r = inv
        for _ in range(4):
            b = ((b << 1) | (b >> 7)) & 0xFF
            r ^= b
        s[x] = r ^ 0x63
    return s


SBOX = _sbox()
INV = [0] * 256
for _i, _v in enumerate(SBOX):
    INV[_v] = _i


def expand(key):
    nk = len(key) // 4
    nr = nk + 6
    w = [list(key[4 * i:4 * i + 4]) for i in range(nk)]
    rc = 1
    for i in range(nk, 4 * (nr + 1)):
        t = list(w[i - 1])
        if i % nk == 0:
            t = [SBOX[b] for b in t[1:] + t[:1]]
            t[0] ^= rc
            rc = _xt(rc)
        elif nk > 6 and i % nk == 4:
            t = [SBOX[b] for b in t]
        w.append([a ^ b for a, b in zip(w[i - nk], t)])
    return [sum(w[4 * r:4 * r + 4], []) for r in range(nr + 1)]


M2 = [_mul(x, 2) for x in range(256)]
M3 = [_mul(x, 3) for x in range(256)]
M9 = [_mul(x, 9) for x in range(256)]
M11 = [_mul(x, 11) for x in range(256)]
M13 = [_mul(x, 13) for x in range(256)]
M14 = [_mul(x, 14) for x in range(256)]


def encrypt(rk, b):
    s = [x ^ k for x, k in zip(b, rk[0])]
    nr = len(rk) - 1
    for r in range(1, nr + 1):
        s = [SBOX[x] for x in s]
        s = [s[(i + 4 * (i % 4)) % 16] for i in range(16)]  # ShiftRows (columna c, fila i%4)
        if r != nr:
            o = []
            for c in range(4):
                a0, a1, a2, a3 = s[4 * c:4 * c + 4]
                o += [M2[a0] ^ M3[a1] ^ a2 ^ a3, a0 ^ M2[a1] ^ M3[a2] ^ a3, a0 ^ a1 ^ M2[a2] ^ M3[a3], M3[a0] ^ a1 ^ a2 ^ M2[a3]]
            s = o
        s = [x ^ k for x, k in zip(s, rk[r])]
    return bytes(s)


def decrypt(rk, b):
    nr = len(rk) - 1
    s = [x ^ k for x, k in zip(b, rk[nr])]
    for r in range(nr - 1, -1, -1):
        s = [s[(i - 4 * (i % 4)) % 16] for i in range(16)]
        s = [INV[x] for x in s]
        s = [x ^ k for x, k in zip(s, rk[r])]
        if r != 0:
            o = []
            for c in range(4):
                a0, a1, a2, a3 = s[4 * c:4 * c + 4]
                o += [M14[a0] ^ M11[a1] ^ M13[a2] ^ M9[a3], M9[a0] ^ M14[a1] ^ M11[a2] ^ M13[a3],
                      M13[a0] ^ M9[a1] ^ M14[a2] ^ M11[a3], M11[a0] ^ M13[a1] ^ M9[a2] ^ M14[a3]]
            s = o
    return bytes(s)


RK = expand(hashlib.sha256(PLABEL).digest())


def P(x):
    return encrypt(RK, x)


def Pinv(y):
    return decrypt(RK, y)


def xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


def hkdf(ikm, info, n):
    prk = hmac.new(SALT, ikm, hashlib.sha256).digest()
    out, t, i = b"", b"", 1
    while len(out) < n:
        t = hmac.new(prk, t + info + bytes([i]), hashlib.sha256).digest()
        out += t
        i += 1
    return out[:n]


def bit(b, i):
    return (b[i >> 3] >> (7 - (i & 7))) & 1


def sample(seed, tag, s):
    return hashlib.sha256(seed + tag + s.to_bytes(4, "big")).digest()[:N]


def fwht(w):
    l = 1
    while l < len(w):
        for i in range(0, len(w), l * 2):
            for j in range(i, i + l):
                x, y = w[j], w[j + l]
                w[j], w[j + l] = x + y, x - y
        l *= 2


def run(r):
    seed, a, b = bytes.fromhex(r["seed"]), bytes.fromhex(r["a"]), bytes.fromhex(r["b"])
    probe = bytes.fromhex(r["probe"])
    m = len(a) // N
    k1 = [hkdf(seed, ("K1/%d" % i).encode(), N) for i in range(m)]
    k2 = [xor(P(xor(a[i * N:(i + 1) * N], k1[i])), b[i * N:(i + 1) * N]) for i in range(m)]
    E = lambda i, x: xor(P(xor(x, k1[i])), k2[i])
    D = lambda i, y: xor(Pinv(xor(y, k2[i])), k1[i])
    ok = all(E(i, a[i * N:(i + 1) * N]) == b[i * N:(i + 1) * N] and D(i, b[i * N:(i + 1) * N]) == a[i * N:(i + 1) * N] for i in range(m))
    out = {"k2": [k.hex() for k in k2], "allOK": ok, "probeE": E(0, probe).hex(), "probeD": D(0, probe).hex()}
    if "samples" in r:  # cálculo
        ns, nb = int(r["samples"]), 8 * N
        cnt = [[0] * nb for _ in range(nb)]
        for s in range(ns):
            x = sample(seed, b"sac", s)
            y = E(0, x)
            for i in range(nb):
                xi = bytearray(x)
                xi[i >> 3] ^= 0x80 >> (i & 7)
                d = xor(y, E(0, bytes(xi)))
                row = cnt[i]
                for j in range(nb):
                    row[j] += bit(d, j)
        e = ns / 2
        tot = sum(map(sum, cnt))
        out["sacMean"] = round(tot / (ns * nb * nb), 6)
        out["sacMaxDev"] = round(max(abs(c / ns - 0.5) for row in cnt for c in row), 6)
        out["sacChi2"] = round(sum((c - e) ** 2 / (e / 2) for row in cnt for c in row), 4)
        outs = []
        for u in range(256):
            x = bytearray(a[:N])
            x[N - 1] = u
            outs.append(E(0, bytes(x)))
        nls, pars = [], True
        for j in range(nb):
            w = [1 - 2 * bit(o, j) for o in outs]
            fwht(w)
            pars = pars and sum(v * v for v in w) == 65536
            nls.append(128 - max(abs(v) for v in w) // 2)
        out["nlMin"], out["nlMean"], out["parseval"] = min(nls), round(sum(nls) / nb, 4), pars
        g = [o[N - 1] for o in outs]
        out["delta"] = max(max(sum(1 for u in range(256) if g[u] ^ g[u ^ d] == v) for v in range(256)) for d in range(1, 256))
    if "pairs" in r:  # ataque de 16 bits
        f = [[P(bytes([rr, x]) + bytes(14))[0] for x in range(256)] for rr in range(4)]

        def p16(x):
            l, rr = x >> 8, x & 255
            for i in range(4):
                l, rr = rr, l ^ f[i][rr]
            return (l << 8) | rr

        tab = [p16(x) for x in range(65536)]
        kk = hkdf(seed, b"toy", 4)
        tk1, tk2 = int.from_bytes(kk[:2], "big"), int.from_bytes(kk[2:], "big")
        xs, seen, i = [], set(), 0
        while len(xs) < 4:
            x = int.from_bytes(a[2 * i:2 * i + 2], "big") if 2 * i + 1 < len(a) else int.from_bytes(sample(seed, b"toy-pt", i)[:2], "big")
            if x not in seen:
                seen.add(x)
                xs.append(x)
            i += 1
        ys = [tab[x ^ tk1] ^ tk2 for x in xs]
        by = [0, 0, 0, 0]
        for g1 in range(65536):
            g2 = tab[xs[0] ^ g1] ^ ys[0]
            okc = 1
            for t in range(1, 4):
                if tab[xs[t] ^ g1] ^ g2 != ys[t]:
                    break
                okc += 1
            for d in range(okc):
                by[d] += 1
        out["byPairs"] = by
        out["trueKey"] = "%04x:%04x" % (tk1, tk2)
    return out


def selftest():
    # FIPS-197, apéndice C.3 (AES-256)
    rk = expand(bytes(range(32)))
    pt = bytes.fromhex("00112233445566778899aabbccddeeff")
    ct = encrypt(rk, pt)
    assert ct.hex() == "8ea2b7ca516745bfeafc49904b496089", ct.hex()
    assert decrypt(rk, ct) == pt
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
