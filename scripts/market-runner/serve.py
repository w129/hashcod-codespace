"""Private, credential-free supervisor. Only the PHP server can access its socket."""
import hashlib
import http.server
import json
import math
import os
import re
import socketserver
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from pathlib import Path

SOCKET = '/run/runner.sock'
LAUNCHER = str(Path(__file__).with_name('isolate.py'))
MAX_BODY = 32 << 20
MAX_MARKETS = 8
markets = {}
lock = threading.RLock()

def finite(value, minimum=0):
    return type(value) in (int, float) and math.isfinite(value) and value >= minimum

class Market:
    def __init__(self, symbol, key, source, mode='live', restarts=0, resume=None):
        self.symbol, self.key, self.mode = symbol, key, mode
        self.resume = resume if finite(resume, 1e-12) and resume <= 1e16 else None
        self.source, self.restarts, self.started_at, self.failed_at = source, restarts, time.monotonic(), None
        self.state, self.error = 'starting', None
        self.bars, self.expected, self.ids = OrderedDict(), OrderedDict(), OrderedDict()
        self.guard = threading.RLock()
        self.last_tick = -1
        fd = os.memfd_create('market-algorithm', os.MFD_CLOEXEC)
        try:
            with os.fdopen(os.dup(fd), 'wb') as f:
                f.write(source.encode('utf-8'))
            os.lseek(fd, 0, os.SEEK_SET)
            self.proc = subprocess.Popen([sys.executable, '-I', '-B', '-u', LAUNCHER, str(fd), self.mode],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                cwd='/', env={'MARKET_LAST_CLOSE': repr(float(self.resume))} if self.resume else {}, start_new_session=True, close_fds=True, pass_fds=(fd,), bufsize=0)
        finally:
            os.close(fd)
        threading.Thread(target=self.drain_errors, daemon=True).start()
        threading.Thread(target=self.read, daemon=True).start()
        threading.Thread(target=self.watch, daemon=True).start()

    def drain_errors(self):
        # User-controlled stderr is drained but never exposed to accounts or logs.
        try:
            while self.proc.stderr.read(4096):
                pass
        finally:
            self.proc.stderr.close()

    def stop(self):
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait(timeout=3)
        if self.proc.stdin:
            self.proc.stdin.close()

    def fail(self, reason):
        with self.guard:
            self.state, self.error, self.failed_at = 'failed', reason, time.monotonic()
        if self.proc.poll() is None:
            self.proc.kill()

    def watch(self):
        time.sleep(15)
        if self.state == 'starting':
            self.fail('El algoritmo no emitió status:started.')

    def read(self):
        count, window = 0, time.monotonic()
        try:
            while True:
                line = self.proc.stdout.readline(16385)
                if not line:
                    break
                if len(line) > 16384 or not line.endswith(b'\n'):
                    raise ValueError('Evento demasiado grande')
                if time.monotonic() - window >= 1:
                    count, window = 0, time.monotonic()
                count += 1
                if count > 250:
                    raise ValueError('Exceso de eventos')
                event = json.loads(line)
                if not isinstance(event, dict):
                    continue
                with self.guard:
                    if event.get('type') == 'status' and event.get('status') == 'started':
                        if event.get('mode') != self.mode:
                            raise ValueError('Modo del algoritmo incorrecto')
                        self.state = 'running'
                    elif self.state == 'running' and event.get('type') == 'candle':
                        self.accept(event)
            self.proc.wait(timeout=3)
            if self.state != 'failed':
                self.fail('Aislamiento Linux no disponible.' if self.proc.returncode == 125 else 'El algoritmo terminó (código %s).' % self.proc.returncode)
        except Exception:
            self.fail('El algoritmo produjo una salida inválida o excedió sus recursos.')
        finally:
            self.proc.stdout.close()

    def accept(self, event):
        if event.get('mode') != self.mode or event.get('synthetic') is not (self.mode == 'demo') or event.get('interval_ms') != 1000:
            raise ValueError('mode')
        if event.get('closed') is not True or event.get('no_trade') is not False:
            return
        c = event.get('candle')
        if not isinstance(c, dict):
            raise ValueError('candle')
        ts = c.get('timestamp')
        if type(ts) is not int or ts % 1000 or ts + 1000 > time.time_ns() // 1000000 + 100:
            raise ValueError('timestamp')
        if self.mode == 'demo':
            values = {k: c.get(k, 0 if k == 'volume' else None) for k in ('open','high','low','close','volume')}
            if not all(finite(v, 0 if k == 'volume' else 1e-12) and v <= 1e16 for k,v in values.items()):
                raise ValueError('invalid synthetic OHLCV')
            if not values['low'] <= min(values['open'], values['close']) <= max(values['open'], values['close']) <= values['high']:
                raise ValueError('invalid synthetic OHLC')
            expected = values
        else:
            expected = self.expected.get(ts)
        # Do not display generated prices as market observations. A closed bar
        # must match actual provider ticks supplied to this run.
        if expected is None:
            return
        for k in ('open','high','low','close','volume'):
            value = c.get(k, 0 if k == 'volume' else None)
            if not finite(value, 0 if k == 'volume' else 1e-12) or not math.isclose(value, expected[k], rel_tol=1e-10, abs_tol=1e-12):
                raise ValueError('provider mismatch')
        bar = {'time':ts // 1000, **expected}
        if ts in self.bars and self.bars[ts] != bar:
            raise ValueError('closed candle changed')
        self.bars[ts] = bar
        while len(self.bars) > 2000:
            self.bars.popitem(last=False)

    def tick(self, tick):
        if self.mode != 'live':
            raise ValueError('Los índices sintéticos no reciben operaciones reales.')
        if not isinstance(tick, dict):
            raise ValueError('Tick inválido.')
        ts, price, volume, ident = (tick.get(k) for k in ('timestamp','price','volume','id'))
        if volume is None:
            volume = 0
        now = time.time_ns() // 1000000
        if type(ts) is not int or ts > now or ts < now - 5000 or not finite(price, 1e-12) or price > 1e16 or not finite(volume) or volume > 1e16 or not isinstance(ident, str) or not 1 <= len(ident) <= 256:
            raise ValueError('Tick inválido o fuera de la ventana de 5 segundos.')
        with self.guard:
            if self.state != 'running':
                raise ValueError('El algoritmo todavía no está ejecutándose.')
            if ident in self.ids:
                return False
            if ts < self.last_tick or ts // 1000 != now // 1000:
                raise ValueError('Tick atrasado: envía operaciones del segundo actual.')
            bucket = ts - ts % 1000
            prev = self.expected.get(bucket)
            bar = dict(open=prev['open'] if prev else price, high=max(prev['high'],price) if prev else price,
                       low=min(prev['low'],price) if prev else price, close=price,
                       volume=(prev['volume'] if prev else 0)+volume)
            if not finite(bar['volume']) or bar['volume'] > 1e16:
                raise ValueError('Volumen inválido.')
            # Avoid a blocking pipe write while holding the supervisor lock.
            packet = (json.dumps(dict(timestamp=ts,price=price,volume=volume,id=ident), allow_nan=False)+'\n').encode()
            os.set_blocking(self.proc.stdin.fileno(), False)
            try:
                if os.write(self.proc.stdin.fileno(), packet) != len(packet):
                    raise OSError('partial')
            except (OSError, BlockingIOError):
                self.fail('No se pudo entregar el tick al algoritmo.')
                raise ValueError('El algoritmo no acepta operaciones.')
            self.expected[bucket] = bar
            self.last_tick = ts
            self.ids[ident] = True
            while len(self.expected) > 2000:
                self.expected.popitem(last=False)
            while len(self.ids) > 100000:
                self.ids.popitem(last=False)
            return True

    def revived(self):
        """A failed algorithm (CPU limit reached, crash, a restart of the container) restarts by itself: after 10 s, then
        20, 40… up to 5 min between attempts. A run that lasted 10 min before failing starts counting again from zero."""
        if self.state != 'failed' or self.failed_at is None:
            return None
        restarts = 0 if self.failed_at - self.started_at >= 600 else self.restarts
        if time.monotonic() - self.failed_at < min(300, 10 * 2 ** restarts):
            return None
        self.stop()
        last = next(reversed(self.bars.values()))['close'] if self.bars else self.resume
        return Market(self.symbol, self.key, self.source, self.mode, restarts + 1, last)
    def snapshot(self):
        with self.guard:
            return dict(state=self.state, error=self.error, key=self.key, mode=self.mode, synthetic=self.mode == 'demo', candles=list(self.bars.values()))

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, result):
        data = json.dumps(result, allow_nan=False).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length', '-1'))
            if size < 1 or size > MAX_BODY:
                self.send(413, {'error':'Capacidad de transporte excedida.'})
                return
            body = json.loads(self.rfile.read(size))
            symbol, key = body.get('symbol'), body.get('key')
            if not isinstance(symbol,str) or not re.fullmatch(r'[A-Z0-9][A-Z0-9._:-]{0,23}',symbol) or not isinstance(key,str) or not re.fullmatch(r'[a-f0-9]{64}',key):
                raise ValueError('Instrumento inválido.')
            with lock:
                market = markets.get(symbol)
                if market and market.key == key and self.path != '/start':
                    revived = market.revived()
                    if revived:
                        market = markets[symbol] = revived
                if self.path == '/start':
                    mode = body.get('mode','live')
                    if mode not in ('live','demo'):
                        raise ValueError('Modo no válido.')
                    source = body.get('source')
                    if not isinstance(source,str) or not source.strip():
                        raise ValueError('Archivo Python vacío.')
                    if market and market.key == key and not body.get('restart'):
                        self.send(200, market.snapshot())
                        return
                    if not market and len(markets) >= MAX_MARKETS:
                        raise ValueError('Capacidad de procesos alcanzada.')
                    if market:
                        market.stop()
                    market = markets[symbol] = Market(symbol,key,source,mode,resume=body.get('resume'))
                elif not market or market.key != key:
                    self.send(404, {'state':'not_started'})
                    return
                elif self.path == '/tick':
                    market.tick(body.get('tick'))
                elif self.path != '/status':
                    self.send(404, {'error':'Ruta inválida.'})
                    return
                self.send(200,market.snapshot())
        except ValueError as exc:
            self.send(422,{'error':str(exc)[:200]})
        except Exception:
            self.send(503,{'error':'Ejecutor interno no disponible.'})

class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(15)
        return sock, address

if __name__ == '__main__':
    if os.getuid() != 53221 or not os.path.isfile('/etc/hashcod-market-jail') or os.path.exists('/proc/self/status'):
        raise SystemExit('market runner requires its isolated filesystem')
    os.umask(0o077)
    try:
        os.unlink(SOCKET)
    except FileNotFoundError:
        pass
    with Server(SOCKET, Handler) as server:
        os.chmod(SOCKET, 0o660)
        server.serve_forever()
