# Índice con cotizaciones reales · velas de 1 segundo a partir de las operaciones del proveedor.
# El proveedor envía cada operación a POST /api/admin/market (action=tick); el ejecutor la reenvía aquí por stdin
# como {"timestamp": ms, "price": …, "volume": …, "id": …}. Al cerrarse cada segundo se emite su vela, que debe
# coincidir con las operaciones recibidas: no se inventan ni se alteran precios.
import json, select, sys, time

MODE = sys.argv[sys.argv.index("--mode") + 1]   # "live"

def emit(event):
    print(json.dumps(event, allow_nan=False), flush=True)

def close(second, bar):
    emit({"type": "candle", "mode": MODE, "synthetic": False, "interval_ms": 1000, "closed": True, "no_trade": False,
          "candle": {"timestamp": second * 1000, **bar}})

emit({"type": "status", "status": "started", "mode": MODE})
stdin = sys.stdin.buffer
bars = {}                     # segundo → vela en curso
buffer = b""
while True:
    ready, _, _ = select.select([stdin], [], [], 0.1)
    if ready:
        chunk = stdin.read1(65536)
        if not chunk:
            break             # el ejecutor cerró la entrada
        buffer += chunk
        *lines, buffer = buffer.split(b"\n")
        for line in lines:
            if not line.strip():
                continue
            tick = json.loads(line)
            second, price, volume = tick["timestamp"] // 1000, tick["price"], tick.get("volume") or 0
            bar = bars.get(second)
            if bar is None:
                bars[second] = {"open": price, "high": price, "low": price, "close": price, "volume": volume}
            else:
                bar["high"], bar["low"] = max(bar["high"], price), min(bar["low"], price)
                bar["close"], bar["volume"] = price, bar["volume"] + volume
    current = int(time.time())
    for second in sorted(s for s in bars if s < current):
        close(second, bars.pop(second))
