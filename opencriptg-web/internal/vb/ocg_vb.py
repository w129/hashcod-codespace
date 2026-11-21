"""OpencriptG · Vertical breakdown — verificador independiente (solo biblioteca estándar).

Recalcula las 20 partes, la expresión P(x) = x^20 + Σ k_i x^(20−i) en GF(2^255 − 19), su valor en m
por suma directa de potencias (no por Horner), la derivada simbólica de orden n y la huella canónica.
"""
import hashlib
import json
import sys
from math import factorial

P = 2 ** 255 - 19
N = 20


def split(src):
    if len(src) < N:
        raise ValueError("corto")
    base, extra = divmod(len(src), N)
    ks, off = [], 0
    for i in range(1, N + 1):
        n = base + (1 if i <= extra else 0)
        ks.append(int.from_bytes(src[off:off + n], "big") % P)
        off += n
    return ks


def falling(e, n):
    if n > e:
        return 0
    r = 1
    for j in range(e - n + 1, e + 1):
        r *= j
    return r


def run(r):
    src, m, order = bytes.fromhex(r["src"]), int(r["m"], 16), int(r["order"])
    ks = split(src)
    coef = {N: 1}
    for i, k in enumerate(ks):
        coef[N - 1 - i] = k
    c = sum(a * pow(m, e, P) for e, a in coef.items()) % P
    dcoef = {e - order: a * falling(e, order) % P for e, a in coef.items() if e >= order}
    cd = sum(a * pow(m, e, P) for e, a in dcoef.items()) % P
    # Teorema de Taylor: P(m+1) = Σ_j P^(j)(m) / j!
    taylor = []
    for j in range(N + 1):
        dj = sum(a * falling(e, j) * pow(m, e - j, P) for e, a in coef.items() if e >= j) % P
        taylor.append(dj * pow(factorial(j) % P, P - 2, P) % P)
    shift = sum(taylor) % P == sum(a * pow(m + 1, e, P) for e, a in coef.items()) % P
    canon = "VB1|p=2^255-19|m=%064x" % m + "".join("|%d:%d" % (e, coef[e]) for e in range(N, -1, -1))
    return {"c": "%064x" % c, "cd": "%064x" % cd, "taylor": ["%064x" % t for t in taylor], "shift": shift,
            "exprHash": hashlib.sha256(canon.encode()).hexdigest(), "ks": [str(k) for k in ks]}


def selftest():
    # P(x) con k_i = i: P(1) = 1 + Σ i = 211, P'(1) = 20 + Σ (20−i)·i = 20 + 1330 = 1350
    src = bytes(range(1, 21))
    r = run({"src": src.hex(), "m": "%064x" % 1, "order": 1})
    assert int(r["c"], 16) == 211 and int(r["cd"], 16) == 1350 and r["shift"], r
    return "ok"


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        print(selftest())
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
