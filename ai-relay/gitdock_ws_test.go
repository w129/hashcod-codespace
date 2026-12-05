package main

// GitDock en vivo (gitdock_ws.go), con conexiones TCP reales: un cliente WebSocket escrito aquí (apretón de manos y marcos
// enmascarados de verdad) contra el relevo, y un PHP falso que sirve /gitdock/api/events con su token y su secuencia.

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeVault struct {
	mu      sync.Mutex
	token   string
	revoked bool
	events  []gdEvent
	calls   int
	auth    []string
}

func (f *fakeVault) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.auth = append(f.auth, r.Header.Get("Authorization")+"|"+r.Header.Get("X-L8-Railway-Real-Ip"))
	if r.URL.Path != "/gitdock/api/events" || r.Header.Get("Authorization") != "Bearer "+f.token || f.revoked {
		w.WriteHeader(401)
		io.WriteString(w, `{"detail":{"error":"unauthorized"}}`)
		return
	}
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	out := gdEvents{LastEventID: "boot-0", Events: []gdEvent{}}
	for _, e := range f.events {
		if e.Seq > after {
			out.Events = append(out.Events, e)
		}
	}
	if n := len(f.events); n > 0 {
		out.Seq, out.LastEventID = f.events[n-1].Seq, f.events[n-1].EventID
	}
	json.NewEncoder(w).Encode(out)
}

func (f *fakeVault) add(typ, id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := int64(len(f.events) + 1)
	f.events = append(f.events, gdEvent{Type: typ, EventID: "evt-" + strconv.FormatInt(n, 10), Seq: n, ResourceID: id, ServerTime: gdNow()})
}

type wsClient struct {
	c net.Conn
	r *bufio.Reader
}

func dialWS(t *testing.T, addr string, hdr map[string]string) (*wsClient, *http.Response) {
	t.Helper()
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	k := make([]byte, 16)
	rand.Read(k)
	req := "GET /gitdock/api/ws HTTP/1.1\r\nHost: hashcodcodespace.dev\r\nUpgrade: websocket\r\nConnection: keep-alive, Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " +
		base64.StdEncoding.EncodeToString(k) + "\r\n"
	for h, v := range hdr {
		req += h + ": " + v + "\r\n"
	}
	io.WriteString(c, req+"\r\n")
	r := bufio.NewReader(c)
	res, err := http.ReadResponse(r, nil)
	if err != nil {
		t.Fatal(err)
	}
	return &wsClient{c, r}, res
}

func (w *wsClient) send(op byte, p []byte, masked bool) {
	b := []byte{0x80 | op}
	mbit := byte(0)
	if masked {
		mbit = 0x80
	}
	if len(p) < 126 {
		b = append(b, mbit|byte(len(p)))
	} else {
		b = append(b, mbit|126, byte(len(p)>>8), byte(len(p)))
	}
	if masked {
		m := []byte{1, 2, 3, 4}
		b = append(b, m...)
		q := make([]byte, len(p))
		for i := range p {
			q[i] = p[i] ^ m[i%4]
		}
		p = q
	}
	w.c.Write(append(b, p...))
}

func (w *wsClient) recv(t *testing.T) (byte, []byte) {
	t.Helper()
	w.c.SetReadDeadline(time.Now().Add(5 * time.Second))
	var h [2]byte
	if _, err := io.ReadFull(w.r, h[:]); err != nil {
		t.Fatalf("leer marco: %v", err)
	}
	if h[1]&0x80 != 0 {
		t.Fatal("el servidor no debe enmascarar")
	}
	n := int(h[1] & 0x7F)
	if n == 126 {
		var b [2]byte
		io.ReadFull(w.r, b[:])
		n = int(binary.BigEndian.Uint16(b[:]))
	}
	p := make([]byte, n)
	io.ReadFull(w.r, p)
	return h[0] & 0x0F, p
}

// recvJSON salta los ping del servidor y devuelve el siguiente mensaje de texto.
func (w *wsClient) recvJSON(t *testing.T) map[string]any {
	t.Helper()
	for {
		op, p := w.recv(t)
		if op == 0x9 {
			continue
		}
		if op != 0x1 {
			t.Fatalf("esperaba texto, llegó op %x (%q)", op, p)
		}
		var m map[string]any
		if err := json.Unmarshal(p, &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
}

func TestGitDockWS(t *testing.T) {
	vault := &fakeVault{token: "gdk_" + strings.Repeat("a", 43)}
	php := httptest.NewServer(vault)
	defer php.Close()
	gdEventsURL, gdPoll = php.URL+"/gitdock/api/events", 50*time.Millisecond
	mux := http.NewServeMux()
	mux.HandleFunc("/gitdock/api/ws", handleGitDockWS)
	relay := httptest.NewServer(mux)
	defer relay.Close()
	addr := strings.TrimPrefix(relay.URL, "http://")
	bearer := map[string]string{"Authorization": "Bearer " + vault.token, "X-L8-Railway-Real-Ip": "203.0.113.9"}

	t.Run("sin upgrade: 426", func(t *testing.T) {
		res, err := http.Get(relay.URL + "/gitdock/api/ws")
		if err != nil || res.StatusCode != 426 {
			t.Fatalf("%v %v", res, err)
		}
	})

	t.Run("sin token: bienvenida y latido, sin eventos", func(t *testing.T) {
		c, res := dialWS(t, addr, nil)
		defer c.c.Close()
		if res.StatusCode != 101 {
			t.Fatalf("estado %d", res.StatusCode)
		}
		if m := c.recvJSON(t); m["type"] != "sync.welcome" || m["event_id"] != "boot-0" {
			t.Fatalf("%v", m)
		}
		c.send(0x1, []byte("hola"), true)
		if m := c.recvJSON(t); m["type"] != "sync.heartbeat" || m["echo"] != "hola" {
			t.Fatalf("%v", m)
		}
	})

	t.Run("token inventado: 401 antes del upgrade", func(t *testing.T) {
		c, res := dialWS(t, addr, map[string]string{"Authorization": "Bearer gdk_malo"})
		defer c.c.Close()
		if res.StatusCode != 401 {
			t.Fatalf("estado %d", res.StatusCode)
		}
	})

	t.Run("con token: eventos en vivo, ping/pong, eco recortado, cierre", func(t *testing.T) {
		vault.add("resource.upserted", "viejo") // ya estaba antes de conectar: no se repite
		c, res := dialWS(t, addr, bearer)
		defer c.c.Close()
		if res.StatusCode != 101 || res.Header.Get("Sec-WebSocket-Accept") == "" {
			t.Fatalf("estado %d", res.StatusCode)
		}
		if m := c.recvJSON(t); m["type"] != "sync.welcome" || m["event_id"] != "evt-1" {
			t.Fatalf("%v", m)
		}
		vault.add("resource.upserted", "guia")
		vault.add("resource.deleted", "guia")
		m := c.recvJSON(t)
		if m["type"] != "resource.upserted" || m["resource_id"] != "guia" || m["event_id"] != "evt-2" {
			t.Fatalf("%v", m)
		}
		if m = c.recvJSON(t); m["type"] != "resource.deleted" || m["event_id"] != "evt-3" {
			t.Fatalf("%v", m)
		}
		c.send(0x9, []byte("p1"), true)
		for {
			op, p := c.recv(t)
			if op == 0x9 {
				continue
			}
			if op != 0xA || string(p) != "p1" {
				t.Fatalf("pong: op %x %q", op, p)
			}
			break
		}
		c.send(0x1, []byte(strings.Repeat("é", 40)), true) // 80 bytes: el eco se corta en 64 sin partir una letra
		if m = c.recvJSON(t); m["type"] != "sync.heartbeat" || m["echo"] != strings.Repeat("é", 32) || m["event_id"] != "evt-3" {
			t.Fatalf("%v", m)
		}
		c.send(0x8, []byte{0x03, 0xE8}, true)
		if op, p := c.recv(t); op != 0x8 || binary.BigEndian.Uint16(p) != 1000 {
			t.Fatalf("cierre: %x %v", op, p)
		}
		vault.mu.Lock()
		got := vault.auth[len(vault.auth)-1]
		vault.mu.Unlock()
		if got != "Bearer "+vault.token+"|203.0.113.9" {
			t.Fatalf("a PHP le llegó %q", got)
		}
	})

	t.Run("marco sin máscara: cierre 1002", func(t *testing.T) {
		c, _ := dialWS(t, addr, nil)
		defer c.c.Close()
		c.recvJSON(t)
		c.send(0x1, []byte("x"), false)
		if op, p := c.recv(t); op != 0x8 || binary.BigEndian.Uint16(p) != 1002 {
			t.Fatalf("%x %v", op, p)
		}
	})

	t.Run("mensaje gigante: cierre 1009", func(t *testing.T) {
		c, _ := dialWS(t, addr, nil)
		defer c.c.Close()
		c.recvJSON(t)
		c.c.Write([]byte{0x81, 0xFF, 0, 0, 0, 0, 0, 0x10, 0, 0, 1, 2, 3, 4})
		if op, p := c.recv(t); op != 0x8 || binary.BigEndian.Uint16(p) != 1009 {
			t.Fatalf("%x %v", op, p)
		}
	})

	t.Run("tope de 4 por token", func(t *testing.T) {
		var open []*wsClient
		for i := 0; i < gdMaxPerToken; i++ {
			c, res := dialWS(t, addr, bearer)
			if res.StatusCode != 101 {
				t.Fatalf("conexión %d: %d", i, res.StatusCode)
			}
			c.recvJSON(t)
			open = append(open, c)
		}
		c, res := dialWS(t, addr, bearer)
		c.c.Close()
		if res.StatusCode != 429 {
			t.Fatalf("la quinta: %d", res.StatusCode)
		}
		for _, o := range open {
			o.c.Close()
		}
	})

	t.Run("tope de 8 por IP (sin token)", func(t *testing.T) {
		ip := map[string]string{"X-L8-Railway-Real-Ip": "198.51.100.7"}
		var open []*wsClient
		for i := 0; i < gdMaxPerIP; i++ {
			c, res := dialWS(t, addr, ip)
			if res.StatusCode != 101 {
				t.Fatalf("conexión %d: %d", i, res.StatusCode)
			}
			c.recvJSON(t)
			open = append(open, c)
		}
		c, res := dialWS(t, addr, ip)
		c.c.Close()
		if res.StatusCode != 429 {
			t.Fatalf("la novena: %d", res.StatusCode)
		}
		c, res = dialWS(t, addr, map[string]string{"X-L8-Railway-Real-Ip": "198.51.100.8"})
		c.c.Close()
		if res.StatusCode != 101 {
			t.Fatalf("otra IP: %d", res.StatusCode)
		}
		for _, o := range open {
			o.c.Close()
		}
	})

	t.Run("token revocado: cierre 1008", func(t *testing.T) {
		deadline := time.Now().Add(3 * time.Second)
		for { // las cinco de antes se liberan cuando el relevo nota el cierre
			gdPerTokenMu.Lock()
			n := gdPerToken["t:"+vault.token]
			gdPerTokenMu.Unlock()
			if n == 0 || time.Now().After(deadline) {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		c, res := dialWS(t, addr, bearer)
		defer c.c.Close()
		if res.StatusCode != 101 {
			t.Fatalf("estado %d", res.StatusCode)
		}
		c.recvJSON(t)
		vault.mu.Lock()
		vault.revoked = true
		vault.mu.Unlock()
		for {
			op, p := c.recv(t)
			if op == 0x9 {
				continue
			}
			if op != 0x8 || binary.BigEndian.Uint16(p) != 1008 || string(p[2:]) != "token revoked" {
				t.Fatalf("%x %q", op, p)
			}
			break
		}
	})
}
