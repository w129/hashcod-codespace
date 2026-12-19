// hashcod-notes-engine: el motor de Notas (docs/NOTES.md). Solo https con TLS mutuo en 127.0.0.1; Caddy le pasa
// /api/notes/* después de preguntarle al gateway de Rust por la sesión (forward_auth → /api/notes-gate).
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

// stateDatabaseURL: la misma regla que sharedKvUrl() en shared-kv.php ("off" = sin base de datos).
func stateDatabaseURL() string {
	for _, k := range []string{"HASHCOD_STATE_DATABASE_URL", "HASHCOD_SEAL_DATABASE_URL"} {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			if strings.EqualFold(v, "off") {
				return ""
			}
			return v
		}
	}
	return ""
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8096", "dirección (solo loopback)")
	dir := flag.String("dir", envOr("HASHCOD_NOTES_DIR", "/var/www/html/data_storage/notes"), "carpeta si no hay base de datos")
	cert := flag.String("tls-cert", "", "certificado del servidor (PEM)")
	key := flag.String("tls-key", "", "clave del servidor (PEM)")
	clientCA := flag.String("client-ca", "", "CA que firma el certificado de cliente de Caddy (PEM)")
	flag.Parse()

	if !strings.HasPrefix(*addr, "127.0.0.1:") && !strings.HasPrefix(*addr, "[::1]:") {
		log.Fatal("el motor de notas solo escucha en loopback")
	}
	if *cert == "" || *key == "" || *clientCA == "" {
		log.Fatal("faltan -tls-cert, -tls-key y -client-ca: el motor solo habla https con TLS mutuo")
	}
	tlsCfg, err := TLSConfig(*cert, *key, *clientCA)
	if err != nil {
		log.Fatalf("tls: %v", err)
	}

	ctx := context.Background()
	var store Store
	if url := stateDatabaseURL(); url != "" {
		store, err = NewPgStore(ctx, url)
		if err != nil {
			log.Fatalf("postgres: %v", err)
		}
		log.Printf("notas en PostgreSQL")
	} else {
		store, err = NewFileStore(*dir)
		if err != nil {
			log.Fatalf("carpeta: %v", err)
		}
		log.Printf("notas en %s (sin base de datos: se pierden en cada despliegue)", *dir)
	}
	eng := NewEngine(store, DefaultTools())
	srv := &http.Server{
		Addr: *addr, Handler: eng.Handler(), TLSConfig: tlsCfg,
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 90 * time.Second, IdleTimeout: 120 * time.Second,
		MaxHeaderBytes: 64 << 10,
	}
	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
		<-sig
		sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()
	log.Printf("notes-engine en https://%s", *addr)
	if err := srv.ListenAndServeTLS("", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	eng.Close()
}
