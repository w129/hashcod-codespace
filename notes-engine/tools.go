package main

// Programas aparte que usa el motor, cada uno en su lenguaje (docs/NOTES.md):
//   - hashcod-notes-index (Rust): búsqueda BM25 con fragmentos, diferencias entre versiones e importación de Markdown.
//   - NotesAudit (Java): verifica por su cuenta la cadena de hashes de manifiestos, instantáneas y deltas.
//   - hashcod-notes-export (C#, NativeAOT): convierte las páginas en un .zip con Markdown y HTML.
//   - yt-dlp: solo lee los datos de un video (título, canal, miniatura) para los bloques de video; nunca descarga.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"
)

type Tools struct {
	IndexBin  string
	JavaBin   string
	AuditCP   string
	ExportBin string
	YtdlpBin  string
}

func envOr(k, d string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return d
}

func DefaultTools() Tools {
	return Tools{
		IndexBin:  envOr("NOTES_INDEX_BIN", "/usr/local/bin/hashcod-notes-index"),
		JavaBin:   envOr("NOTES_JAVA_BIN", "java"),
		AuditCP:   envOr("NOTES_AUDIT_CP", "/usr/local/lib/hashcod-notes"),
		ExportBin: envOr("NOTES_EXPORT_BIN", "/usr/local/bin/hashcod-notes-export"),
		YtdlpBin:  envOr("NOTES_YTDLP_BIN", "yt-dlp"),
	}
}

var ErrToolMissing = errors.New("programa no instalado")

func available(bin string) bool {
	if strings.Contains(bin, "/") {
		st, err := os.Stat(bin)
		return err == nil && !st.IsDir() && st.Mode()&0o111 != 0
	}
	_, err := exec.LookPath(bin)
	return err == nil
}

// run ejecuta un programa con tiempo límite, entrada por stdin y salida con tope de tamaño.
func run(ctx context.Context, timeout time.Duration, maxOut int, stdin []byte, bin string, args ...string) ([]byte, error) {
	if !available(bin) {
		return nil, fmt.Errorf("%w: %s", ErrToolMissing, bin)
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Stdin = bytes.NewReader(stdin)
	var out, errb limitedBuffer
	out.max, errb.max = maxOut, 8192
	cmd.Stdout, cmd.Stderr = &out, &errb
	cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "LANG=C.UTF-8", "HOME=/tmp", "DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1"}
	err := cmd.Run()
	if out.over {
		return nil, fmt.Errorf("%s: salida demasiado grande", bin)
	}
	if err != nil {
		msg := strings.TrimSpace(errb.String())
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return nil, fmt.Errorf("%s: %v %s", bin, err, msg)
	}
	return out.Bytes(), nil
}

type limitedBuffer struct {
	bytes.Buffer
	max  int
	over bool
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if l.Len()+len(p) > l.max {
		l.over = true
		return 0, errors.New("límite de salida")
	}
	return l.Buffer.Write(p)
}

// ---- Rust: búsqueda, diferencias, Markdown ----

type SearchDoc struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

type SearchHit struct {
	ID      string  `json:"id"`
	Score   float64 `json:"score"`
	Snippet string  `json:"snippet"`
}

func (t Tools) Search(ctx context.Context, q string, docs []SearchDoc) ([]SearchHit, error) {
	in, _ := json.Marshal(map[string]any{"query": q, "docs": docs, "limit": 30})
	out, err := run(ctx, 5*time.Second, 1<<20, in, t.IndexBin, "search")
	if err != nil {
		return nil, err
	}
	var hits []SearchHit
	return hits, json.Unmarshal(out, &hits)
}

type DiffLine struct {
	Op   string `json:"op"` // eq | add | del
	Text string `json:"text"`
}

func (t Tools) Diff(ctx context.Context, a, b string) ([]DiffLine, error) {
	in, _ := json.Marshal(map[string]string{"a": a, "b": b})
	out, err := run(ctx, 5*time.Second, 2<<20, in, t.IndexBin, "diff")
	if err != nil {
		return nil, err
	}
	var d []DiffLine
	return d, json.Unmarshal(out, &d)
}

func (t Tools) Markdown(ctx context.Context, md string) ([]Block, error) {
	out, err := run(ctx, 5*time.Second, 4<<20, []byte(md), t.IndexBin, "md2blocks")
	if err != nil {
		return nil, err
	}
	var bl []Block
	return bl, json.Unmarshal(out, &bl)
}

// ---- Java: auditoría ----

type AuditReport struct {
	OK        bool     `json:"ok"`
	Manifests int      `json:"manifests"`
	Objects   int      `json:"objects"`
	Anchor    string   `json:"anchor"`
	Errors    []string `json:"errors"`
}

func (t Tools) Audit(ctx context.Context, input string) (*AuditReport, error) {
	out, err := run(ctx, 30*time.Second, 1<<20, []byte(input), t.JavaBin, "-Xss512k", "-XX:+UseSerialGC", "-Xmx96m", "-cp", t.AuditCP, "NotesAudit")
	if err != nil {
		return nil, err
	}
	var r AuditReport
	return &r, json.Unmarshal(out, &r)
}

func (t Tools) AuditAvailable() bool {
	_, err := os.Stat(t.AuditCP + "/NotesAudit.class")
	return err == nil && available(t.JavaBin)
}

// ---- C#: exportación ----

func (t Tools) Export(ctx context.Context, pagesJSON []byte) ([]byte, error) {
	return run(ctx, 30*time.Second, 64<<20, pagesJSON, t.ExportBin)
}

// ---- yt-dlp: datos de un video ----

type VideoMeta struct {
	URL       string `json:"url"`
	Title     string `json:"title"`
	Channel   string `json:"channel,omitempty"`
	Duration  int    `json:"duration,omitempty"`
	Thumbnail string `json:"thumbnail,omitempty"`
	EmbedURL  string `json:"embed"`
	Provider  string `json:"provider"`
}

var videoHosts = map[string]string{
	"youtube.com": "youtube", "www.youtube.com": "youtube", "m.youtube.com": "youtube", "youtu.be": "youtube",
	"vimeo.com": "vimeo", "www.vimeo.com": "vimeo", "player.vimeo.com": "vimeo",
}

var ytID = func(s string) bool {
	if len(s) != 11 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// ParseVideoURL acepta solo enlaces https de YouTube o Vimeo y devuelve una URL canónica y la del reproductor incrustado.
func ParseVideoURL(raw string) (canon, embed, provider string, ok bool) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return "", "", "", false
	}
	provider = videoHosts[strings.ToLower(u.Hostname())]
	switch provider {
	case "youtube":
		id := ""
		if strings.EqualFold(u.Hostname(), "youtu.be") {
			id = strings.Trim(u.Path, "/")
		} else if strings.HasPrefix(u.Path, "/shorts/") || strings.HasPrefix(u.Path, "/embed/") {
			id = strings.Trim(u.Path[strings.Index(u.Path[1:], "/")+1:], "/")
		} else {
			id = u.Query().Get("v")
		}
		if !ytID(id) {
			return "", "", "", false
		}
		return "https://www.youtube.com/watch?v=" + id, "https://www.youtube-nocookie.com/embed/" + id, provider, true
	case "vimeo":
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		id := parts[len(parts)-1]
		if id == "" || len(id) > 12 || strings.Trim(id, "0123456789") != "" {
			return "", "", "", false
		}
		return "https://vimeo.com/" + id, "https://player.vimeo.com/video/" + id, provider, true
	}
	return "", "", "", false
}

func (t Tools) Video(ctx context.Context, raw string) (*VideoMeta, error) {
	canon, embed, provider, ok := ParseVideoURL(raw)
	if !ok {
		return nil, fmt.Errorf("%w: solo enlaces https de YouTube o Vimeo", errInvalid)
	}
	meta := &VideoMeta{URL: canon, EmbedURL: embed, Provider: provider}
	out, err := run(ctx, 20*time.Second, 8<<20, nil, t.YtdlpBin, "--dump-single-json", "--skip-download", "--no-playlist",
		"--no-warnings", "--no-call-home", "--socket-timeout", "10", "--", canon)
	if err != nil {
		return meta, err // el reproductor sirve igual; faltan título y miniatura
	}
	var j struct {
		Title     string  `json:"title"`
		Channel   string  `json:"channel"`
		Uploader  string  `json:"uploader"`
		Duration  float64 `json:"duration"`
		Thumbnail string  `json:"thumbnail"`
	}
	if err := json.Unmarshal(out, &j); err != nil {
		return meta, err
	}
	meta.Title = clipRunes(j.Title, 300)
	meta.Channel = clipRunes(firstNonEmpty(j.Channel, j.Uploader), 200)
	meta.Duration = int(j.Duration)
	if safeURL(j.Thumbnail) {
		meta.Thumbnail = j.Thumbnail
	}
	return meta, nil
}

func firstNonEmpty(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}
