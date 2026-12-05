package main

// Cliente HTTPS del protocolo de gitdock en Hashcod (docs/GITDOCK.md). Solo https:// — nunca habla HTTP.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type api struct {
	base  string // https://hashcodcodespace.dev/gitdock
	token string
	hc    *http.Client
}

type resourceSummary struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	SHA256    string `json:"sha256"`
	UpdatedAt string `json:"updated_at"`
}

type resource struct {
	Frontmatter struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		SHA256 string `json:"sha256"`
	} `json:"frontmatter"`
	Body string `json:"body"`
}

// errAuth: el token ya no sirve (revocado o mal copiado).
var errAuth = errors.New("el token no es válido o fue revocado: crea otro en el botón GitDock del editor de Hashcod")

func cleanBase(raw string) (string, error) {
	raw = strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("la dirección %q no es válida", raw)
	}
	if u.Scheme != "https" {
		return "", fmt.Errorf("la dirección tiene que empezar con https:// (GitDock nunca usa HTTP)")
	}
	if u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return "", fmt.Errorf("la dirección no lleva usuario, ? ni #")
	}
	return raw, nil
}

func newAPI(base, token string) (*api, error) {
	b, err := cleanBase(base)
	if err != nil {
		return nil, err
	}
	return &api{base: b, token: token, hc: &http.Client{Timeout: 30 * time.Second}}, nil
}

func (a *api) do(method, path string, in, out any) (int, error) {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return 0, err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, a.base+path, body)
	if err != nil {
		return 0, err
	}
	if a.token != "" {
		req.Header.Set("Authorization", "Bearer "+a.token)
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("User-Agent", "gitdock-hashcod/"+version)
	res, err := a.hc.Do(req)
	if err != nil {
		return 0, fmt.Errorf("no se pudo conectar con %s: %w", a.base, err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode == 401 {
		return 401, errAuth
	}
	if res.StatusCode >= 400 {
		var e struct {
			Error   string `json:"error"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(raw, &e)
		msg := e.Message
		if msg == "" {
			msg = strings.TrimSpace(string(raw))
			if len(msg) > 200 {
				msg = msg[:200]
			}
		}
		return res.StatusCode, fmt.Errorf("Hashcod respondió %d: %s", res.StatusCode, msg)
	}
	if out != nil && json.Unmarshal(raw, out) != nil {
		return res.StatusCode, fmt.Errorf("respuesta inesperada de %s (¿es la dirección de GitDock?)", a.base)
	}
	return res.StatusCode, nil
}

func (a *api) health() (map[string]any, error) {
	var h map[string]any
	_, err := a.do("GET", "/api/health", nil, &h)
	if err == nil && h["status"] != "ok" {
		err = fmt.Errorf("%s no parece un servidor de GitDock", a.base)
	}
	return h, err
}

func (a *api) list() ([]resourceSummary, error) {
	var r struct {
		Items []resourceSummary `json:"items"`
	}
	_, err := a.do("GET", "/api/resources", nil, &r)
	return r.Items, err
}

func (a *api) get(id string) (*resource, error) {
	var r resource
	_, err := a.do("GET", "/api/resources/"+url.PathEscape(id), nil, &r)
	return &r, err
}

func (a *api) put(id, title, body string) (string, error) {
	var r struct {
		SHA256 string `json:"sha256"`
	}
	_, err := a.do("PUT", "/api/resources/"+url.PathEscape(id), map[string]any{"title": title, "body": body, "category": "engineering",
		"language": "markdown", "source_repo": "gitdock-hashcod", "tags": []string{}, "privacy_level": "private"}, &r)
	return r.SHA256, err
}

func (a *api) del(id string) error {
	status, err := a.do("DELETE", "/api/resources/"+url.PathEscape(id), nil, nil)
	if status == 404 {
		return nil // ya no estaba
	}
	return err
}
