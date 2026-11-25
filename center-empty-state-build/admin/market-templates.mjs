// Plantillas de algoritmos para crear índices en Admin › Mercado (docs/HASHCOD_MARKET.md).
// Cada una cumple el contrato del ejecutor integrado (scripts/market-runner/serve.py) y está probada contra él:
//   · Python continuo: el archivo se ejecuta con --mode live|demo --interval 1 --tick-ms 100, escribe JSON por stdout
//     (primero {"type":"status","status":"started","mode":…}) y una vela cerrada por segundo; en live recibe los ticks
//     del proveedor por stdin y sus velas deben coincidir exactamente con esos ticks.
//   · Filtro: una función keep(time, open, high, low, close, volume) que decide qué velas importadas se muestran.

// Variable de entorno que el ejecutor entrega al arrancar: el último cierre guardado del índice (vacía la primera vez).
export const MARKET_RESUME_ENV = 'MARKET_LAST_CLOSE';

const RANDOM_WALK = `# Índice sintético de demostración · paseo aleatorio con reversión a la media.
# Genera una vela cerrada por segundo. Son valores de demostración: no son precios reales.
# Tras un reinicio continúa desde el último cierre guardado (MARKET_LAST_CLOSE), sin salto en el gráfico.
import json, math, os, random, sys, time

MODE = sys.argv[sys.argv.index("--mode") + 1]   # "demo"
BASE = 1000.0          # nivel inicial del índice
VOLATILITY = 0.0006    # variación típica por paso (0,06 %)
REVERSION = 0.002      # fuerza con que vuelve hacia BASE
STEPS = 10             # pasos por vela (cada 100 ms)

def emit(event):
    print(json.dumps(event, allow_nan=False), flush=True)

emit({"type": "status", "status": "started", "mode": MODE})
price = float(os.environ.get("MARKET_LAST_CLOSE") or BASE)
while True:
    now = time.time()
    second = int(now)
    time.sleep(max(0.0, second + 1 - now))
    open_ = high = low = price
    volume = 0.0
    for _ in range(STEPS):
        drift = REVERSION * math.log(BASE / price)
        price *= math.exp(drift + random.gauss(0, VOLATILITY))
        high, low = max(high, price), min(low, price)
        volume += random.randint(1, 20)
    emit({"type": "candle", "mode": MODE, "synthetic": True, "interval_ms": 1000, "closed": True, "no_trade": False,
          "candle": {"timestamp": second * 1000, "open": round(open_, 6), "high": round(high, 6),
                     "low": round(low, 6), "close": round(price, 6), "volume": volume}})
`;

const BASKET = `# Índice sintético ponderado · cesta de componentes con base 1000.
# Cada componente se mueve por su cuenta; el índice es la suma ponderada de sus rendimientos.
# Cambia COMPONENTS para definir tu propia cesta (las ponderaciones deben sumar 1).
# Tras un reinicio continúa desde el último cierre guardado (MARKET_LAST_CLOSE), sin salto en el gráfico.
import json, math, os, random, sys, time

MODE = sys.argv[sys.argv.index("--mode") + 1]   # "demo"
BASE = 1000.0
COMPONENTS = [
    # (nombre, ponderación, volatilidad por paso)
    ("Tecnología", 0.40, 0.0009),
    ("Energía",    0.25, 0.0007),
    ("Finanzas",   0.20, 0.0005),
    ("Consumo",    0.15, 0.0004),
]
STEPS = 10

def emit(event):
    print(json.dumps(event, allow_nan=False), flush=True)

assert abs(sum(w for _, w, _ in COMPONENTS) - 1) < 1e-9, "las ponderaciones deben sumar 1"
emit({"type": "status", "status": "started", "mode": MODE})
start = float(os.environ.get("MARKET_LAST_CLOSE") or BASE) / BASE
levels = [start] * len(COMPONENTS)        # todos parten del nivel guardado (1 = 100 % de la base)
market = 0.0                              # factor común que mueve a todos a la vez

def index_value():
    return BASE * sum(w * level for (_, w, _), level in zip(COMPONENTS, levels))

value = index_value()
while True:
    now = time.time()
    second = int(now)
    time.sleep(max(0.0, second + 1 - now))
    open_ = high = low = value
    for _ in range(STEPS):
        market = 0.9 * market + random.gauss(0, 0.0003)
        for i, (_, _, vol) in enumerate(COMPONENTS):
            levels[i] *= math.exp(market + random.gauss(0, vol) - 0.0001 * math.log(levels[i]))
        value = index_value()
        high, low = max(high, value), min(low, value)
    emit({"type": "candle", "mode": MODE, "synthetic": True, "interval_ms": 1000, "closed": True, "no_trade": False,
          "candle": {"timestamp": second * 1000, "open": round(open_, 6), "high": round(high, 6),
                     "low": round(low, 6), "close": round(value, 6), "volume": 0}})
`;

const LIVE = `# Índice con cotizaciones reales · velas de 1 segundo a partir de las operaciones del proveedor.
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
        *lines, buffer = buffer.split(b"\\n")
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
`;

const FILTER = `# Filtro de velas importadas · decide qué velas reales del proveedor se muestran.
# No crea ni modifica precios: solo devuelve True (mostrar) o False (ocultar) para cada vela.
# Se admite un subconjunto de Python: comparaciones, and / or / not, aritmética y abs / min / max.
def keep(time, open, high, low, close, volume):
    # Velas válidas con operaciones y un rango coherente (máximo ≥ mínimo, cierre positivo).
    return close > 0 and volume > 0 and high >= low
`;

export const MARKET_TEMPLATES = [
  { id: 'random-walk', recipeMode: 'runner', runnerMode: 'demo', file: 'indice-sintetico.py', title: 'Índice sintético',
    summary: 'Paseo aleatorio con reversión a la media. Ideal para probar el mercado.', source: RANDOM_WALK },
  { id: 'basket', recipeMode: 'runner', runnerMode: 'demo', file: 'indice-cesta.py', title: 'Cesta ponderada',
    summary: 'Cuatro componentes con ponderaciones y base 1000. Edita COMPONENTS para tu cesta.', source: BASKET },
  { id: 'live', recipeMode: 'runner', runnerMode: 'live', file: 'indice-cotizaciones.py', title: 'Cotizaciones reales',
    summary: 'Velas de 1 segundo con operaciones reales: se conecta solo a Coinbase Exchange (BTC-USD u otro par).', source: LIVE,
    feed: { source: 'coinbase', product: 'BTC-USD' } },
  { id: 'filter', recipeMode: 'filter', runnerMode: 'live', file: 'filtro-velas.py', title: 'Filtro de velas',
    summary: 'Muestra solo velas importadas con operaciones y rango coherente.', source: FILTER },
];
