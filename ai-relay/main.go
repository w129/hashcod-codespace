// Relevo de IA de Hashcod (docs/AI_CHAT.md): el chat de cada IA de la página de comienzo habla con este servicio, que reenvía la
// conversación al proveedor con la clave que manda el navegador y devuelve la respuesta en vivo (SSE). Va aparte de PHP para que una
// respuesta larga no detenga la plataforma (php -S atiende de a una). No guarda ni anota las claves ni las conversaciones.
//
// Caddy le pasa /api/ai-chat/*; antes de cada petición pregunta a PHP (AI_RELAY_GATE, /api/ai-chat-gate) si hay una sesión de
// Hashcod válida, con las mismas cookies, navegador y host del visitante.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	maxBody       = 2 << 20
	streamTimeout = 6 * time.Minute
	maxConcurrent = 64
)

var (
	gateURL    string
	keyProblem = regexp.MustCompile(`(?i)(api[ _-]?key|apikey|credential|unauthori[sz]ed|authenticat|invalid token|bad credentials)`)
	upstream   = &http.Client{Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 120 * time.Second,
		MaxIdleConnsPerHost:   8,
		IdleConnTimeout:       90 * time.Second,
		ForceAttemptHTTP2:     true,
	}}
	gateClient = &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{Proxy: nil}}
	slots      = make(chan struct{}, maxConcurrent)
	// Solo para las pruebas: un servidor local que hace de proveedor. Únicamente se acepta http://127.0.0.1:<puerto> (nunca otro
	// host), así ni puesta por error en producción podría llevarse una clave fuera de la máquina.
	overrideBase = loopbackOnly(os.Getenv("AI_RELAY_TEST_BASE"))
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8095", "dirección de escucha (solo local; Caddy está delante)")
	flag.Parse()
	gateURL = os.Getenv("AI_RELAY_GATE")
	if gateURL == "" {
		gateURL = "http://127.0.0.1:8001/api/ai-chat-gate"
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ai-chat/health", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]any{"ok": true}) })
	mux.HandleFunc("/api/ai-chat/stream", guarded(handleStream))
	mux.HandleFunc("/api/ai-chat/models", guarded(handleModels))
	mux.HandleFunc("/gitdock/api/ws", handleGitDockWS) // GitDock en vivo (gitdock_ws.go)
	srv := &http.Server{Addr: *addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	log.Printf("ai-relay en %s (puerta: %s)", *addr, gateURL)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, private")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": msg})
}

// sameOrigin: solo la propia página de Hashcod puede usar el relevo (además de la sesión).
func sameOrigin(r *http.Request) bool {
	if !strings.EqualFold(r.Header.Get("X-Requested-With"), "XMLHttpRequest") || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		return false
	}
	o := r.Header.Get("Origin")
	if o == "" {
		return false
	}
	u, err := url.Parse(o)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && strings.EqualFold(u.Host, r.Host)
}

// gate pregunta a PHP si la visita tiene una sesión válida; devuelve el estado y el mensaje de PHP si dice que no.
func gate(r *http.Request) (int, string) {
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, gateURL, nil)
	if err != nil {
		return 503, ""
	}
	req.Host = r.Host
	for _, h := range []string{"Cookie", "User-Agent", "Origin", "Referer", "X-Requested-With", "Sec-Fetch-Site"} {
		if v := r.Header.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	// El esquema y la IP del visitante: Caddy los pone (y reemplaza lo que mande el navegador) en estos metadatos privados, que PHP
	// solo acepta desde la propia máquina, igual que en su paso normal hacia PHP.
	for _, h := range []string{"X-L8-Railway-Proto", "X-L8-Railway-Real-Ip", "X-L8-Railway-Request-Id", "X-L8-Render-Cf-Ip"} {
		if v := r.Header.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	res, err := gateClient.Do(req)
	if err != nil {
		return 503, ""
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	if res.StatusCode == 204 || res.StatusCode == 200 {
		return 204, ""
	}
	var j struct {
		Error string `json:"error"`
	}
	_ = json.Unmarshal(raw, &j)
	return res.StatusCode, j.Error
}

type handler func(w http.ResponseWriter, r *http.Request, p provider, key string, body []byte)

func guarded(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			fail(w, 405, "Método no permitido.")
			return
		}
		if !sameOrigin(r) {
			fail(w, 403, "Petición de otro sitio.")
			return
		}
		if status, msg := gate(r); status != 204 {
			if status == 503 {
				fail(w, 503, "No se pudo comprobar tu sesión. Inténtalo de nuevo.")
				return
			}
			if msg == "" {
				msg = "Inicia sesión en Hashcod para usar la IA."
			}
			fail(w, status, msg)
			return
		}
		key := strings.TrimSpace(r.Header.Get("X-Hashcod-Ai-Key"))
		if len(key) < 8 || len(key) > 512 || strings.ContainsAny(key, " \t\r\n") || !isPrintableASCII(key) {
			fail(w, 400, "Falta la clave de la IA o no tiene un formato válido.")
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
		if err != nil || len(body) > maxBody {
			fail(w, 413, "La conversación es demasiado grande.")
			return
		}
		var probe struct {
			Provider string `json:"provider"`
		}
		if json.Unmarshal(body, &probe) != nil {
			fail(w, 400, "Petición no válida.")
			return
		}
		p, ok := providers[probe.Provider]
		if !ok {
			fail(w, 400, "Esa IA no está en la lista.")
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			fail(w, 503, "Hay muchas conversaciones a la vez. Inténtalo en unos segundos.")
			return
		}
		h(w, r, p, key, body)
	}
}

func loopbackOnly(v string) string {
	u, err := url.Parse(v)
	if v == "" || err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.Path != "" {
		return ""
	}
	return "http://" + u.Host
}

func isPrintableASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x21 || s[i] > 0x7e {
			return false
		}
	}
	return true
}

func baseFor(p provider, models bool) string {
	if overrideBase != "" {
		return overrideBase + "/" + p.ID
	}
	if models && p.ModelsBase != "" {
		return p.ModelsBase
	}
	return p.Base
}

func authorize(req *http.Request, p provider, key string) {
	if p.Auth == "x-api-key" {
		req.Header.Set("x-api-key", key)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	if p.ID == "copilot" {
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	}
	req.Header.Set("User-Agent", "Hashcod-AI-Relay/1")
}

// upstreamError responde con el error del proveedor: su estado y su mensaje, más uno claro en español.
func upstreamError(w http.ResponseWriter, p provider, res *http.Response) {
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 16<<10))
	detail := providerMessage(raw)
	status := res.StatusCode
	// Algunos (Google) responden 400 a una clave mala: si el mensaje habla de la clave, se dice así.
	if status == 400 && keyProblem.MatchString(detail) {
		status = 401
	}
	writeJSON(w, 502, map[string]any{"ok": false, "status": res.StatusCode, "error": friendlyError(p, status), "detail": detail, "keyProblem": status == 401 || status == 403})
}

// ── /api/ai-chat/stream ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type sseWriter struct {
	w http.ResponseWriter
	f http.Flusher
}

func (s *sseWriter) emit(event string, v any) {
	b, _ := json.Marshal(v)
	_, _ = s.w.Write([]byte("event: " + event + "\ndata: "))
	_, _ = s.w.Write(b)
	_, _ = s.w.Write([]byte("\n\n"))
	if s.f != nil {
		s.f.Flush()
	}
}

func handleStream(w http.ResponseWriter, r *http.Request, p provider, key string, body []byte) {
	var cr ChatRequest
	if err := json.Unmarshal(body, &cr); err != nil {
		fail(w, 400, "Petición no válida.")
		return
	}
	if msg := cr.validate(); msg != "" {
		fail(w, 400, msg)
		return
	}
	var payload map[string]any
	if p.Kind == "anthropic" {
		payload = anthropicBody(&cr)
	} else {
		payload = openAIBody(p, &cr)
	}
	buf, _ := json.Marshal(payload)
	ctx, cancel := context.WithTimeout(r.Context(), streamTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseFor(p, false)+p.ChatPath, bytes.NewReader(buf))
	if err != nil {
		fail(w, 500, "No se pudo preparar la petición.")
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	authorize(req, p, key)
	res, err := upstream.Do(req)
	if err != nil {
		fail(w, 502, "No se pudo conectar con "+p.Name+". Inténtalo de nuevo.")
		return
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		upstreamError(w, p, res)
		return
	}
	// Una respuesta 200 que no es un flujo SSE (un error en JSON o una página de un intermediario) no debe verse como una
	// respuesta vacía: se avisa con lo que haya dicho.
	if ct := strings.ToLower(res.Header.Get("Content-Type")); !strings.Contains(ct, "event-stream") {
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 16<<10))
		detail := providerMessage(raw)
		writeJSON(w, 502, map[string]any{"ok": false, "status": res.StatusCode, "error": "Respuesta inesperada de " + p.Name + ".", "detail": detail, "keyProblem": keyProblem.MatchString(detail)})
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-store, private")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	f, _ := w.(http.Flusher)
	out := &sseWriter{w: w, f: f}
	out.emit("open", map[string]any{"provider": p.ID, "model": cr.Model})
	var rerr error
	if p.Kind == "anthropic" {
		rerr = relayAnthropic(res.Body, out)
	} else {
		rerr = relayOpenAI(res.Body, out)
	}
	if rerr != nil && ctx.Err() == nil {
		out.emit("error", map[string]any{"message": "Se cortó la respuesta de " + p.Name + "."})
	}
}

// ── /api/ai-chat/models ───────────────────────────────────────────────────────────────────────────────────────────────────────────

func handleModels(w http.ResponseWriter, r *http.Request, p provider, key string, body []byte) {
	if p.ModelsPath == "" {
		writeJSON(w, 200, map[string]any{"ok": true, "models": p.Defaults, "listed": false})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseFor(p, true)+p.ModelsPath, nil)
	if err != nil {
		fail(w, 500, "No se pudo preparar la petición.")
		return
	}
	authorize(req, p, key)
	req.Header.Set("Accept", "application/json")
	res, err := upstream.Do(req)
	if err != nil {
		fail(w, 502, "No se pudo conectar con "+p.Name+". Inténtalo de nuevo.")
		return
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		upstreamError(w, p, res)
		return
	}
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	models := parseModels(p, raw)
	if len(models) == 0 {
		writeJSON(w, 200, map[string]any{"ok": true, "models": p.Defaults, "listed": false})
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "models": models, "listed": true})
}
