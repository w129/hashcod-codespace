package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type pki struct{ dir, ca, srvCert, srvKey, cliCert, cliKey, gwCert, gwKey string }

func writePEM(t *testing.T, path, typ string, der []byte) {
	if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: typ, Bytes: der}), 0o600); err != nil {
		t.Fatal(err)
	}
}

// newPKI arma una CA local y dos certificados (servidor y cliente), como hace docker-entrypoint.sh con openssl.
func newPKI(t *testing.T) pki {
	dir := t.TempDir()
	p := pki{dir: dir, ca: filepath.Join(dir, "ca.pem"), srvCert: filepath.Join(dir, "srv.pem"), srvKey: filepath.Join(dir, "srv.key"),
		cliCert: filepath.Join(dir, "cli.pem"), cliKey: filepath.Join(dir, "cli.key"), gwCert: filepath.Join(dir, "gw.pem"), gwKey: filepath.Join(dir, "gw.key")}
	caKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	caTpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "hashcod-notes-ca"}, IsCA: true,
		BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour)}
	caDER, _ := x509.CreateCertificate(rand.Reader, caTpl, caTpl, &caKey.PublicKey, caKey)
	caCert, _ := x509.ParseCertificate(caDER)
	writePEM(t, p.ca, "CERTIFICATE", caDER)
	leaf := func(cn string, usage x509.ExtKeyUsage, certPath, keyPath string, serial int64) {
		k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		tpl := &x509.Certificate{SerialNumber: big.NewInt(serial), Subject: pkix.Name{CommonName: cn}, ExtKeyUsage: []x509.ExtKeyUsage{usage},
			KeyUsage: x509.KeyUsageDigitalSignature, DNSNames: []string{"hashcod-notes.internal"}, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
			NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour)}
		der, _ := x509.CreateCertificate(rand.Reader, tpl, caCert, &k.PublicKey, caKey)
		writePEM(t, certPath, "CERTIFICATE", der)
		kd, _ := x509.MarshalECPrivateKey(k)
		writePEM(t, keyPath, "EC PRIVATE KEY", kd)
	}
	leaf("hashcod-notes.internal", x509.ExtKeyUsageServerAuth, p.srvCert, p.srvKey, 2)
	leaf("caddy", x509.ExtKeyUsageClientAuth, p.cliCert, p.cliKey, 3)
	leaf("hashcod-gateway", x509.ExtKeyUsageClientAuth, p.gwCert, p.gwKey, 4)
	return p
}

func TestHTTPSMutualTLSAndAPI(t *testing.T) {
	p := newPKI(t)
	st, _ := NewFileStore(t.TempDir())
	eng := NewEngine(st, Tools{IndexBin: "/nonexistent", JavaBin: "/nonexistent", ExportBin: "/nonexistent", YtdlpBin: "/nonexistent"})
	defer eng.bus.Close()
	cfg, err := TLSConfig(p.srvCert, p.srvKey, p.ca)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(eng.Handler())
	srv.TLS = cfg
	srv.StartTLS()
	defer srv.Close()

	pool := x509.NewCertPool()
	caPEM, _ := os.ReadFile(p.ca)
	pool.AppendCertsFromPEM(caPEM)
	cli, _ := tls.LoadX509KeyPair(p.cliCert, p.cliKey)
	good := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, Certificates: []tls.Certificate{cli}, ServerName: "hashcod-notes.internal"}}}
	noCert := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, ServerName: "hashcod-notes.internal"}}}

	if !strings.HasPrefix(srv.URL, "https://") {
		t.Fatalf("no es https: %s", srv.URL)
	}
	// Sin certificado de cliente: la conexión TLS no se completa.
	if res, err := noCert.Get(srv.URL + "/api/notes/healthz"); err == nil {
		res.Body.Close()
		t.Fatal("aceptó un cliente sin certificado")
	}
	// Con certificado pero sin la cuenta que pone Caddy: 401.
	res, err := good.Get(srv.URL + "/api/notes/workspace")
	if err != nil || res.StatusCode != 401 {
		t.Fatalf("sin cuenta: %v %v", err, res)
	}
	res.Body.Close()

	key := make([]byte, 32)
	_, _ = rand.Read(key)
	s, _ := newSealer(key)
	do := func(method, path string, body any) (int, map[string]any) {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req, _ := http.NewRequest(method, srv.URL+path, &buf)
		req.Header.Set("X-Notes-Acct", testAcct)
		req.Header.Set("X-Notes-Key", base64.StdEncoding.EncodeToString(key))
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
		res, err := good.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var j map[string]any
		_ = json.NewDecoder(res.Body).Decode(&j)
		return res.StatusCode, j
	}
	// Un código que dejó PHP en la bandeja aparece al abrir Notas.
	_ = st.PushOutbox(t.Context(), testAcct, "code.issued", sealOutbox(s, testAcct, codeIssued{Code: "K7Q-4MP", Names: []string{"plan.pdf"}, Count: 1, Bytes: 2048, At: 1}))
	code, j := do("GET", "/api/notes/workspace", nil)
	if code != 200 || j["newCodes"].(float64) != 1 {
		t.Fatalf("workspace: %d %v", code, j)
	}
	page := map[string]any{"id": "p1", "title": "Plan", "blocks": []map[string]any{{"id": "b1", "type": "text", "text": "<script>x</script>", "rich": []map[string]any{{"t": "<b>hola</b>", "b": true}, {"t": " a", "b": true, "href": "javascript:alert(1)", "color": "url(x)"}}}}}
	code, j = do("PUT", "/api/notes/page", map[string]any{"page": page})
	if code != 200 {
		t.Fatalf("guardar: %d %v", code, j)
	}
	// El texto es de datos tipados: «<b>» queda como texto literal, el campo text de un bloque de texto se descarta, y un
	// enlace o color no permitidos se quitan; los dos trozos con el mismo formato se unen.
	blk := j["page"].(map[string]any)["blocks"].([]any)[0].(map[string]any)
	if _, has := blk["text"]; has {
		t.Fatalf("guardó text en un bloque de texto: %v", blk)
	}
	rich := blk["rich"].([]any)
	if len(rich) != 1 || rich[0].(map[string]any)["t"] != "<b>hola</b> a" || rich[0].(map[string]any)["href"] != nil || rich[0].(map[string]any)["color"] != nil {
		t.Fatalf("rich: %v", rich)
	}
	// Sin X-Requested-With, un cambio se rechaza.
	req, _ := http.NewRequest("PUT", srv.URL+"/api/notes/page", strings.NewReader(`{}`))
	req.Header.Set("X-Notes-Acct", testAcct)
	req.Header.Set("X-Notes-Key", base64.StdEncoding.EncodeToString(key))
	if res, _ := good.Do(req); res == nil || res.StatusCode != 403 {
		t.Fatal("aceptó un cambio sin X-Requested-With")
	}
	page["title"] = "Plan v2"
	do("PUT", "/api/notes/page", map[string]any{"page": page})
	_, j = do("GET", "/api/notes/history?page=p1", nil)
	vs := j["versions"].([]any)
	if len(vs) != 2 {
		t.Fatalf("historial: %v", j)
	}
	first := vs[1].(map[string]any)["id"].(string)
	code, j = do("POST", "/api/notes/restore", map[string]any{"version": first, "page": "p1"})
	if code != 200 || j["page"].(map[string]any)["title"] != "Plan" {
		t.Fatalf("restaurar: %d %v", code, j)
	}
	// Búsqueda sin el programa en Rust: el respaldo en Go lo dice.
	_, j = do("GET", "/api/notes/search?q=hola", nil)
	if j["engine"] != "go-simple" || len(j["hits"].([]any)) != 1 {
		t.Fatalf("búsqueda: %v", j)
	}
	// Exportar sin el programa en C#: 503 honesto.
	if code, _ = do("POST", "/api/notes/export", map[string]any{}); code != 503 {
		t.Fatalf("exportar sin C#: %d", code)
	}
	// Papelera y borrado definitivo.
	if code, _ = do("POST", "/api/notes/purge", map[string]any{"id": "p1"}); code != 400 {
		t.Fatalf("borró sin papelera: %d", code)
	}
	page["trashed"] = true
	do("PUT", "/api/notes/page", map[string]any{"page": page})
	if code, _ = do("POST", "/api/notes/purge", map[string]any{"id": "p1"}); code != 200 {
		t.Fatalf("purgar: %d", code)
	}
	_, j = do("GET", "/api/notes/workspace", nil)
	if n := len(j["pages"].([]any)); n != 1 { // queda la de Códigos
		t.Fatalf("páginas tras purgar: %d", n)
	}
}

// El gateway de Rust guarda el código de una subida; Caddy (lo que pide el navegador) no puede llamar a la ruta interna.
func TestInternalCodeOnlyFromGateway(t *testing.T) {
	p := newPKI(t)
	st, _ := NewFileStore(t.TempDir())
	eng := NewEngine(st, Tools{IndexBin: "/nonexistent", JavaBin: "/nonexistent", ExportBin: "/nonexistent", YtdlpBin: "/nonexistent"})
	defer eng.bus.Close()
	cfg, err := TLSConfig(p.srvCert, p.srvKey, p.ca)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(eng.Handler())
	srv.TLS = cfg
	srv.StartTLS()
	defer srv.Close()
	pool := x509.NewCertPool()
	caPEM, _ := os.ReadFile(p.ca)
	pool.AppendCertsFromPEM(caPEM)
	client := func(cert, key string) *http.Client {
		c, _ := tls.LoadX509KeyPair(cert, key)
		return &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, Certificates: []tls.Certificate{c}, ServerName: "hashcod-notes.internal"}}}
	}
	caddy, gateway := client(p.cliCert, p.cliKey), client(p.gwCert, p.gwKey)
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	do := func(c *http.Client, method, path, body string) (int, map[string]any) {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		req.Header.Set("X-Notes-Acct", testAcct)
		req.Header.Set("X-Notes-Key", base64.StdEncoding.EncodeToString(key))
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var j map[string]any
		_ = json.NewDecoder(res.Body).Decode(&j)
		return res.StatusCode, j
	}
	good := `{"code":"K7Q-4MP","names":["plan.pdf"],"count":1,"bytes":2048,"expires":0,"at":1}`
	if code, j := do(caddy, "POST", "/api/notes/internal/code", good); code != 403 {
		t.Fatalf("Caddy entró en la ruta interna: %d %v", code, j)
	}
	if code, _ := do(gateway, "POST", "/api/notes/internal/code", `{"code":"no vale"}`); code != 400 {
		t.Fatalf("código inválido: %d", code)
	}
	if code, j := do(gateway, "POST", "/api/notes/internal/code", good); code != 200 || j["applied"].(float64) != 1 {
		t.Fatalf("gateway: %d %v", code, j)
	}
	// Ya está en la página de Códigos de la cuenta (y no se vuelve a aplicar al abrir Notas).
	code, j := do(caddy, "GET", "/api/notes/workspace", "")
	if code != 200 || j["newCodes"].(float64) != 0 {
		t.Fatalf("workspace: %d %v", code, j)
	}
	found := false
	for _, pg := range j["pages"].([]any) {
		if pg.(map[string]any)["id"] == "codes" {
			found = true
		}
	}
	if !found {
		t.Fatalf("sin página de Códigos: %v", j["pages"])
	}
	code, j = do(caddy, "GET", "/api/notes/page?id=codes", "")
	if code != 200 || !strings.Contains(fmt.Sprint(j["page"]), "K7Q-4MP") {
		t.Fatalf("el código no está en la página: %d %v", code, j)
	}
}

func TestParseVideoURL(t *testing.T) {
	ok := map[string]string{
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
		"https://youtu.be/dQw4w9WgXcQ":                "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
		"https://www.youtube.com/shorts/dQw4w9WgXcQ":  "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
		"https://vimeo.com/76979871":                  "https://player.vimeo.com/video/76979871",
	}
	for in, want := range ok {
		if _, embed, _, good := ParseVideoURL(in); !good || embed != want {
			t.Errorf("%s → %s %v", in, embed, good)
		}
	}
	for _, bad := range []string{"http://youtu.be/dQw4w9WgXcQ", "https://evil.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/../../etc",
		"https://user@youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com:8080/watch?v=dQw4w9WgXcQ", "https://vimeo.com/abc"} {
		if _, _, _, good := ParseVideoURL(bad); good {
			t.Errorf("aceptó %s", bad)
		}
	}
}

type recorder struct {
	code int
	h    http.Header
	body bytes.Buffer
}

func newRecorder() *recorder                    { return &recorder{code: 200, h: http.Header{}} }
func (r *recorder) Header() http.Header         { return r.h }
func (r *recorder) Write(b []byte) (int, error) { return r.body.Write(b) }
func (r *recorder) WriteHeader(c int)           { r.code = c }
func newReq() *http.Request                     { r, _ := http.NewRequest("POST", "/api/notes/export", nil); return r }
