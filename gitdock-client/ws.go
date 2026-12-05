package main

// WSS de GitDock (/gitdock/api/ws) escrito con la biblioteca estándar (RFC 6455): TLS, apretón de manos con Sec-WebSocket-Accept
// comprobado, marcos del cliente enmascarados, ping/pong y cierre. Cada «resource.upserted» / «resource.deleted» avisa por eventCh.

import (
	"bufio"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"
)

type wsEvent struct {
	Type       string `json:"type"`
	EventID    string `json:"event_id"`
	ResourceID string `json:"resource_id"`
}

type wsClient struct {
	c  net.Conn
	r  *bufio.Reader
	mu sync.Mutex
}

// errClosed1008: el servidor cerró por política (token revocado).
var errClosed1008 = errors.New("Hashcod cerró la conexión en vivo: el token fue revocado")

func dialWS(base, token string) (*wsClient, error) {
	u, err := url.Parse(base + "/api/ws")
	if err != nil || u.Scheme != "https" {
		return nil, fmt.Errorf("dirección no válida para WSS")
	}
	host := u.Host
	if u.Port() == "" {
		host = net.JoinHostPort(u.Hostname(), "443")
	}
	c, err := tls.DialWithDialer(&net.Dialer{Timeout: 15 * time.Second}, "tcp", host, &tls.Config{ServerName: u.Hostname(), MinVersion: tls.VersionTLS12})
	if err != nil {
		return nil, fmt.Errorf("no se pudo abrir wss://%s: %w", u.Host, err)
	}
	k := make([]byte, 16)
	_, _ = rand.Read(k)
	key := base64.StdEncoding.EncodeToString(k)
	req := "GET " + u.EscapedPath() + " HTTP/1.1\r\nHost: " + u.Host + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n" +
		"Sec-WebSocket-Key: " + key + "\r\nAuthorization: Bearer " + token + "\r\nUser-Agent: gitdock-hashcod/" + version + "\r\n\r\n"
	_ = c.SetDeadline(time.Now().Add(15 * time.Second))
	if _, err := io.WriteString(c, req); err != nil {
		c.Close()
		return nil, err
	}
	r := bufio.NewReader(c)
	res, err := http.ReadResponse(r, nil)
	if err != nil {
		c.Close()
		return nil, err
	}
	if res.StatusCode == 401 {
		c.Close()
		return nil, errAuth
	}
	sumk := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	if res.StatusCode != 101 || res.Header.Get("Sec-WebSocket-Accept") != base64.StdEncoding.EncodeToString(sumk[:]) {
		c.Close()
		return nil, fmt.Errorf("el servidor no aceptó la conexión en vivo (%d)", res.StatusCode)
	}
	_ = c.SetDeadline(time.Time{})
	return &wsClient{c: c, r: r}, nil
}

func (w *wsClient) send(op byte, p []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	b := []byte{0x80 | op}
	switch n := len(p); {
	case n < 126:
		b = append(b, 0x80|byte(n))
	case n <= 0xFFFF:
		b = append(b, 0x80|126, byte(n>>8), byte(n))
	default:
		return errors.New("mensaje demasiado grande")
	}
	m := make([]byte, 4)
	_, _ = rand.Read(m)
	b = append(b, m...)
	for i, x := range p {
		b = append(b, x^m[i%4])
	}
	_ = w.c.SetWriteDeadline(time.Now().Add(10 * time.Second))
	_, err := w.c.Write(b)
	return err
}

func (w *wsClient) close() {
	_ = w.send(0x8, []byte{0x03, 0xE8})
	_ = w.c.Close()
}

// next devuelve el siguiente mensaje de texto; responde los ping. Un cierre del servidor sale como error.
func (w *wsClient) next(idle time.Duration) ([]byte, error) {
	var msg []byte
	for {
		_ = w.c.SetReadDeadline(time.Now().Add(idle))
		var h [2]byte
		if _, err := io.ReadFull(w.r, h[:]); err != nil {
			return nil, err
		}
		fin, op := h[0]&0x80 != 0, h[0]&0x0F
		if h[1]&0x80 != 0 {
			return nil, errors.New("el servidor mandó un marco enmascarado")
		}
		n := uint64(h[1] & 0x7F)
		switch n {
		case 126:
			var b [2]byte
			if _, err := io.ReadFull(w.r, b[:]); err != nil {
				return nil, err
			}
			n = uint64(binary.BigEndian.Uint16(b[:]))
		case 127:
			var b [8]byte
			if _, err := io.ReadFull(w.r, b[:]); err != nil {
				return nil, err
			}
			n = binary.BigEndian.Uint64(b[:])
		}
		if n > 1<<20 {
			return nil, errors.New("mensaje demasiado grande")
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(w.r, p); err != nil {
			return nil, err
		}
		switch op {
		case 0x9:
			if err := w.send(0xA, p); err != nil {
				return nil, err
			}
			continue
		case 0xA:
			continue
		case 0x8:
			code := 1005
			if len(p) >= 2 {
				code = int(binary.BigEndian.Uint16(p))
			}
			_ = w.c.Close()
			if code == 1008 {
				return nil, errClosed1008
			}
			return nil, fmt.Errorf("conexión en vivo cerrada (%d)", code)
		}
		msg = append(msg, p...)
		if fin {
			return msg, nil
		}
	}
}

// listen lee eventos hasta que se corta; manda un latido cada 30 s para que nadie cierre la conexión callada.
func (w *wsClient) listen(events chan<- wsEvent) error {
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case <-t.C:
				if w.send(0x1, []byte("latido")) != nil {
					return
				}
			}
		}
	}()
	for {
		raw, err := w.next(90 * time.Second)
		if err != nil {
			return err
		}
		var e wsEvent
		if json.Unmarshal(raw, &e) == nil && (e.Type == "resource.upserted" || e.Type == "resource.deleted" || e.Type == "sync.welcome") {
			events <- e
		}
	}
}
