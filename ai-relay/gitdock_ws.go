// GitDock en vivo (docs/GITDOCK.md): WSS /gitdock/api/ws con el mismo protocolo que el servidor de referencia de gitdock
// (platform_server.py): al conectar manda «sync.welcome», a cada mensaje del cliente responde «sync.heartbeat» (con «echo»), y cada
// cambio de la bóveda llega como «resource.upserted» / «resource.deleted». PHP no mantiene conexiones abiertas (php -S atiende pocas a
// la vez), así que este relevo sostiene el WebSocket y le pregunta a PHP por los eventos nuevos (GET /gitdock/api/events?after=N) con
// el mismo token de la persona cada pocos segundos.
//
// El token va en Authorization: Bearer (o X-API-Key, o ?token= para clientes que no pueden poner cabeceras). Sin token: bienvenida y
// latidos, sin eventos (como no hay bóveda, no hay nada que avisar). Token malo o revocado: 401 / cierre 1008.
// WebSocket (RFC 6455) escrito con la biblioteca estándar: apretón de manos, marcos enmascarados, texto, ping/pong y cierre.
package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

const (
	wsGUID        = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	gdMaxConns    = 128
	gdMaxPerToken = 4
	gdMaxPerIP    = 8
	gdMaxFrame    = 64 << 10
)

var (
	gdEventsURL  = envOr("GITDOCK_EVENTS", "http://127.0.0.1:8001/gitdock/api/events")
	gdPoll       = 3 * time.Second
	gdPing       = 25 * time.Second
	gdIdle       = 75 * time.Second
	gdClient     = &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{Proxy: nil}}
	gdConns      atomic.Int64
	gdPerToken   = map[string]int{}
	gdPerTokenMu sync.Mutex
)

func envOr(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

type gdEvent struct {
	Type       string `json:"type"`
	EventID    string `json:"event_id"`
	Seq        int64  `json:"seq"`
	ResourceID string `json:"resource_id"`
	ServerTime string `json:"server_time"`
}

type gdEvents struct {
	LastEventID string    `json:"last_event_id"`
	Seq         int64     `json:"seq"`
	Events      []gdEvent `json:"events"`
}

func gdNow() string { return time.Now().UTC().Format("2006-01-02T15:04:05Z") }

func gdToken(r *http.Request) string {
	if a := r.Header.Get("Authorization"); len(a) > 7 && strings.EqualFold(a[:7], "bearer ") {
		return strings.TrimSpace(a[7:])
	}
	if k := strings.TrimSpace(r.Header.Get("X-API-Key")); k != "" {
		return k
	}
	return strings.TrimSpace(r.URL.Query().Get("token"))
}

// gdFetch pide a PHP los eventos después de «after» con el token de la persona y los metadatos privados de Caddy (IP del visitante).
func gdFetch(r *http.Request, token string, after int64) (int, *gdEvents) {
	req, err := http.NewRequest(http.MethodGet, gdEventsURL+"?after="+strconv.FormatInt(after, 10), nil)
	if err != nil {
		return 503, nil
	}
	req.Host = r.Host
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("User-Agent", "hashcod-gitdock-ws")
	for _, h := range []string{"X-L8-Railway-Proto", "X-L8-Railway-Real-Ip", "X-L8-Railway-Request-Id", "X-L8-Render-Cf-Ip"} {
		if v := r.Header.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	res, err := gdClient.Do(req)
	if err != nil {
		return 503, nil
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		io.Copy(io.Discard, io.LimitReader(res.Body, 8192))
		return res.StatusCode, nil
	}
	var ev gdEvents
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&ev) != nil {
		return 502, nil
	}
	return 200, &ev
}

func gdClientIP(r *http.Request) string {
	for _, h := range []string{"X-L8-Railway-Real-Ip", "X-L8-Render-Cf-Ip"} {
		if v := strings.TrimSpace(r.Header.Get(h)); v != "" && net.ParseIP(v) != nil {
			return v
		}
	}
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	return host
}

func headerHas(h http.Header, name, token string) bool {
	for _, v := range h.Values(name) {
		for _, p := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(p), token) {
				return true
			}
		}
	}
	return false
}

func handleGitDockWS(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || !headerHas(r.Header, "Connection", "upgrade") || !headerHas(r.Header, "Upgrade", "websocket") {
		w.Header().Set("Upgrade", "websocket")
		writeJSON(w, http.StatusUpgradeRequired, map[string]any{"error": "upgrade_required", "message": "WebSocket required"})
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if raw, err := base64.StdEncoding.DecodeString(key); err != nil || len(raw) != 16 || r.Header.Get("Sec-WebSocket-Version") != "13" {
		w.Header().Set("Sec-WebSocket-Version", "13")
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "bad_handshake", "message": "Invalid WebSocket handshake"})
		return
	}
	token := gdToken(r)
	var last = "boot-0"
	var seq int64
	if token != "" {
		status, ev := gdFetch(r, token, 1<<62)
		if status == 401 {
			writeJSON(w, 401, map[string]any{"detail": map[string]any{"error": "unauthorized", "message": "Invalid Bearer token"}})
			return
		}
		if status != 200 {
			writeJSON(w, 503, map[string]any{"error": "unavailable", "message": "GitDock storage is unavailable; try again."})
			return
		}
		last, seq = ev.LastEventID, ev.Seq
	}
	// topes: en total y por token
	if gdConns.Add(1) > gdMaxConns {
		gdConns.Add(-1)
		writeJSON(w, 503, map[string]any{"error": "busy", "message": "Too many live connections; try again later."})
		return
	}
	defer gdConns.Add(-1)
	// por token y por IP del visitante (la que Caddy pone en su metadato privado): nadie acapara las conexiones en vivo
	keys := []struct {
		k   string
		max int
	}{{"ip:" + gdClientIP(r), gdMaxPerIP}}
	if token != "" {
		keys = append(keys, struct {
			k   string
			max int
		}{"t:" + token, gdMaxPerToken})
	}
	gdPerTokenMu.Lock()
	for _, k := range keys {
		if gdPerToken[k.k] >= k.max {
			gdPerTokenMu.Unlock()
			writeJSON(w, 429, map[string]any{"error": "rate_limited", "message": "Too many live connections; close one and try again."})
			return
		}
	}
	for _, k := range keys {
		gdPerToken[k.k]++
	}
	gdPerTokenMu.Unlock()
	defer func() {
		gdPerTokenMu.Lock()
		for _, k := range keys {
			if gdPerToken[k.k]--; gdPerToken[k.k] <= 0 {
				delete(gdPerToken, k.k)
			}
		}
		gdPerTokenMu.Unlock()
	}()

	hj, ok := w.(http.Hijacker)
	if !ok {
		writeJSON(w, 500, map[string]any{"error": "unsupported"})
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	defer conn.Close()
	sum := sha1.Sum([]byte(key + wsGUID))
	if _, err := rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
		base64.StdEncoding.EncodeToString(sum[:]) + "\r\n\r\n"); err != nil || rw.Flush() != nil {
		return
	}

	ws := &wsConn{c: conn, r: rw.Reader}
	done := make(chan struct{})
	var once sync.Once
	// al terminar por nuestro lado (token revocado, error al escribir), la lectura pendiente acaba pronto
	stop := func() { once.Do(func() { close(done); conn.SetReadDeadline(time.Now().Add(2 * time.Second)) }) }
	var lastMu sync.Mutex
	current := func() string { lastMu.Lock(); defer lastMu.Unlock(); return last }

	if ws.sendJSON(map[string]any{"type": "sync.welcome", "event_id": last, "server_time": gdNow(), "active_conns": gdConns.Load()}) != nil {
		return
	}

	// eventos nuevos (solo con token) y ping para que ningún intermediario corte una conexión callada
	go func() {
		defer stop()
		poll := time.NewTicker(gdPoll)
		ping := time.NewTicker(gdPing)
		defer poll.Stop()
		defer ping.Stop()
		for {
			select {
			case <-done:
				return
			case <-ping.C:
				if ws.write(0x9, nil) != nil {
					return
				}
			case <-poll.C:
				if token == "" {
					continue
				}
				status, ev := gdFetch(r, token, seq)
				if status == 401 {
					ws.close(1008, "token revoked")
					return
				}
				if status != 200 {
					continue // PHP ocupado o reiniciando: se vuelve a intentar en el próximo turno
				}
				for _, e := range ev.Events {
					if e.Seq <= seq {
						continue
					}
					seq = e.Seq
					if ws.sendJSON(map[string]any{"type": e.Type, "event_id": e.EventID, "resource_id": e.ResourceID, "server_time": e.ServerTime, "active_conns": gdConns.Load()}) != nil {
						return
					}
				}
				if ev.Seq > seq { // eventos que ya salieron de la ventana de PHP: se sigue desde el último
					seq = ev.Seq
				}
				lastMu.Lock()
				last = ev.LastEventID
				lastMu.Unlock()
			}
		}
	}()

	// lo que manda el cliente
	defer stop()
	for {
		select {
		case <-done:
			return
		default:
			conn.SetReadDeadline(time.Now().Add(gdIdle)) // un pong o cualquier mensaje del cliente renueva el plazo
		}
		op, msg, err := ws.read()
		if err != nil {
			var ce wsCloseErr
			if errors.As(err, &ce) {
				ws.close(ce.code, ce.reason)
			}
			return
		}
		switch op {
		case 0x1, 0x2:
			echo := msg
			if len(echo) > 64 {
				echo = echo[:64]
			}
			for len(echo) > 0 && !utf8.Valid(echo) {
				echo = echo[:len(echo)-1]
			}
			if ws.sendJSON(map[string]any{"type": "sync.heartbeat", "event_id": current(), "server_time": gdNow(), "active_conns": gdConns.Load(), "echo": string(echo)}) != nil {
				return
			}
		case 0x8:
			code := 1000
			if len(msg) >= 2 {
				code = int(binary.BigEndian.Uint16(msg))
			}
			if code == 1005 || code == 1006 || code == 1015 {
				code = 1000
			}
			ws.close(code, "")
			return
		case 0x9:
			if ws.write(0xA, msg) != nil {
				return
			}
		}
	}
}

// ---- marcos (RFC 6455)

type wsConn struct {
	c      net.Conn
	r      *bufio.Reader
	mu     sync.Mutex
	closed bool
}

type wsCloseErr struct {
	code   int
	reason string
}

func (e wsCloseErr) Error() string { return e.reason }

func (ws *wsConn) write(op byte, payload []byte) error {
	ws.mu.Lock()
	defer ws.mu.Unlock()
	if ws.closed {
		return net.ErrClosed
	}
	hdr := []byte{0x80 | op}
	switch n := len(payload); {
	case n < 126:
		hdr = append(hdr, byte(n))
	case n <= 0xFFFF:
		hdr = append(hdr, 126, byte(n>>8), byte(n))
	default:
		hdr = append(hdr, 127, 0, 0, 0, 0, byte(n>>24), byte(n>>16), byte(n>>8), byte(n))
	}
	ws.c.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if _, err := ws.c.Write(append(hdr, payload...)); err != nil {
		ws.closed = true
		return err
	}
	if op == 0x8 {
		ws.closed = true
	}
	return nil
}

func (ws *wsConn) sendJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return ws.write(0x1, b)
}

func (ws *wsConn) close(code int, reason string) {
	p := make([]byte, 2, 2+len(reason))
	binary.BigEndian.PutUint16(p, uint16(code))
	ws.write(0x8, append(p, reason...))
}

// read devuelve el siguiente mensaje completo (une fragmentos) o un control; los marcos del cliente tienen que venir enmascarados.
func (ws *wsConn) read() (byte, []byte, error) {
	var msgOp byte
	var msg []byte
	for {
		var h [2]byte
		if _, err := io.ReadFull(ws.r, h[:]); err != nil {
			return 0, nil, err
		}
		fin, op, masked := h[0]&0x80 != 0, h[0]&0x0F, h[1]&0x80 != 0
		if h[0]&0x70 != 0 {
			return 0, nil, wsCloseErr{1002, "reserved bits"}
		}
		if !masked {
			return 0, nil, wsCloseErr{1002, "unmasked frame"}
		}
		n := int64(h[1] & 0x7F)
		switch n {
		case 126:
			var b [2]byte
			if _, err := io.ReadFull(ws.r, b[:]); err != nil {
				return 0, nil, err
			}
			n = int64(binary.BigEndian.Uint16(b[:]))
		case 127:
			var b [8]byte
			if _, err := io.ReadFull(ws.r, b[:]); err != nil {
				return 0, nil, err
			}
			n = int64(binary.BigEndian.Uint64(b[:]))
		}
		isControl := op&0x8 != 0
		if isControl && (n > 125 || !fin) {
			return 0, nil, wsCloseErr{1002, "bad control frame"}
		}
		if n < 0 || n > gdMaxFrame || int64(len(msg))+n > gdMaxFrame {
			return 0, nil, wsCloseErr{1009, "message too big"}
		}
		var mask [4]byte
		if _, err := io.ReadFull(ws.r, mask[:]); err != nil {
			return 0, nil, err
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(ws.r, p); err != nil {
			return 0, nil, err
		}
		for i := range p {
			p[i] ^= mask[i%4]
		}
		if isControl {
			if op == 0x8 || op == 0x9 || op == 0xA {
				return op, p, nil
			}
			return 0, nil, wsCloseErr{1002, "unknown opcode"}
		}
		switch {
		case op == 0x0 && msgOp == 0:
			return 0, nil, wsCloseErr{1002, "unexpected continuation"}
		case op != 0x0 && msgOp != 0:
			return 0, nil, wsCloseErr{1002, "expected continuation"}
		case op == 0x1 || op == 0x2:
			msgOp = op
		case op != 0x0:
			return 0, nil, wsCloseErr{1002, "unknown opcode"}
		}
		msg = append(msg, p...)
		if fin {
			if msgOp == 0x1 && !utf8.Valid(msg) {
				return 0, nil, wsCloseErr{1007, "invalid utf-8"}
			}
			return msgOp, msg, nil
		}
	}
}
