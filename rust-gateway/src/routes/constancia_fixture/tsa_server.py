import http.server, ssl, subprocess, sys, tempfile, os
d = sys.argv[1]; tls = sys.argv[2]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get('Content-Length', '0'))
        q = self.rfile.read(n)
        with tempfile.NamedTemporaryFile(dir=d, delete=False) as f:
            f.write(q); qp = f.name
        rp = qp + '.tsr'
        code = subprocess.call(['openssl', 'ts', '-reply', '-queryfile', qp, '-config', os.path.join(d, 'tsa.cnf'), '-out', rp], stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
        body = open(rp, 'rb').read() if code == 0 else b''
        for p in (qp, rp):
            try: os.unlink(p)
            except OSError: pass
        self.send_response(200); self.send_header('Content-Type', 'application/timestamp-reply'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
s = http.server.HTTPServer(('127.0.0.1', 0), H)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(os.path.join(tls, 'cert.pem'), os.path.join(tls, 'key.pem'))
s.socket = ctx.wrap_socket(s.socket, server_side=True)
print(s.server_address[1], flush=True)
s.serve_forever()
