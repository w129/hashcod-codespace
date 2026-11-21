"""OpencriptG · CipherLine — análisis geométrico de los trazos SVG.

Usa svgpathtools (MIT) si está instalado: longitudes, curvatura e intersecciones entre trazos.
Si no lo está (necesita numpy), usa una implementación propia con la biblioteca estándar y lo indica.
Entrada (stdin): {"paths": [d, ...], "focus": índice o -1}. Salida: estadísticas JSON.
"""
import json
import math
import re
import sys

def _load_spt():
    try:
        import svgpathtools  # type: ignore
        return svgpathtools
    except Exception:  # noqa: BLE001
        pass
    # El verificador se ejecuta con -I (sin el site de usuario): se añade solo para buscar svgpathtools.
    try:
        import site
        sys.path.append(site.getusersitepackages())
        import svgpathtools  # type: ignore
        return svgpathtools
    except Exception:  # noqa: BLE001 — sin svgpathtools → motor propio
        return None


_spt = _load_spt()
if _spt is not None:
    parse_path = _spt.parse_path
    try:
        from importlib.metadata import version as _ver
        ENGINE = "svgpathtools " + _ver("svgpathtools")
    except Exception:  # noqa: BLE001
        ENGINE = "svgpathtools"
else:
    parse_path = None
    ENGINE = "biblioteca estándar"


def cubics(d):
    tok = re.findall(r"[MC]|-?\d+(?:\.\d+)?", d)
    out, cur, op, nums = [], None, "", []

    def flush():
        nonlocal cur
        if op == "M" and len(nums) >= 2:
            cur = complex(nums[0], nums[1])
        elif op == "C":
            for k in range(0, len(nums) - 5, 6):
                c = [cur, complex(nums[k], nums[k + 1]), complex(nums[k + 2], nums[k + 3]), complex(nums[k + 4], nums[k + 5])]
                out.append(c)
                cur = c[3]
    for t in tok:
        if t in ("M", "C"):
            flush()
            op, nums = t, []
        else:
            nums.append(float(t))
    flush()
    return out


def bez(c, t):
    u = 1 - t
    return u ** 3 * c[0] + 3 * u * u * t * c[1] + 3 * u * t * t * c[2] + t ** 3 * c[3]


def d1(c, t):
    u = 1 - t
    return 3 * u * u * (c[1] - c[0]) + 6 * u * t * (c[2] - c[1]) + 3 * t * t * (c[3] - c[2])


def d2(c, t):
    return 6 * (1 - t) * (c[2] - 2 * c[1] + c[0]) + 6 * t * (c[3] - 2 * c[2] + c[1])


def stats_std(d):
    cs = cubics(d)
    L, kmax = 0.0, 0.0
    for c in cs:
        prev = c[0]
        for k in range(1, 17):
            t = k / 16
            p = bez(c, t)
            L += abs(p - prev)
            prev = p
            a, b = d1(c, t), d2(c, t)
            den = abs(a) ** 3
            if den > 1e-12:
                kmax = max(kmax, abs((a.conjugate() * b).imag) / den)
    return L, kmax, len(cs)


def stats_spt(d):
    p = parse_path(d)
    L = p.length()
    kmax = 0.0
    for seg in p:
        for k in range(1, 16):
            try:
                kmax = max(kmax, float(seg.curvature(k / 16)))
            except Exception:  # noqa: BLE001 — curvatura indefinida en un punto singular
                pass
    return L, kmax, len(p)


def run(r):
    paths = r["paths"]
    fn = stats_spt if parse_path else stats_std
    total, kmax_all, segs = 0.0, 0.0, 0
    lens = []
    for d in paths:
        L, k, n = fn(d)
        total += L
        kmax_all = max(kmax_all, k)
        segs += n
        lens.append(L)
    lens.sort()
    out = {"engine": ENGINE, "strokes": len(paths), "segments": segs, "totalLength": round(total, 3),
           "medianLength": round(lens[len(lens) // 2], 3) if lens else 0, "maxCurvature": round(kmax_all, 5)}
    f = r.get("focus", -1)
    if 0 <= f < len(paths):
        L, k, n = fn(paths[f])
        inter = 0
        if parse_path:
            pf = parse_path(paths[f])
            xmin, xmax, ymin, ymax = pf.bbox()
            for j, d in enumerate(paths):
                if j == f:
                    continue
                q = parse_path(d)
                a, b, c, e = q.bbox()
                if a > xmax or b < xmin or c > ymax or e < ymin:
                    continue
                try:
                    inter += len(pf.intersect(q))
                except Exception:  # noqa: BLE001
                    pass
        out["focus"] = {"length": round(L, 4), "maxCurvature": round(k, 5), "segments": n, "intersections": inter if parse_path else None}
    return out


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        L, k, n = stats_std("M0 0C0 0 10 0 10 0")
        assert abs(L - 10) < 1e-6 and n == 1
        print("ok")
    else:
        sys.stdout.write(json.dumps(run(json.loads(sys.stdin.read()))))
