package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

const testAcct = "0123456789abcdef0123456789abcdef"

func testSealer(t testing.TB) *sealer {
	k := make([]byte, 32)
	_, _ = rand.Read(k)
	s, err := newSealer(k)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// stores devuelve los almacenes a probar: siempre el de disco y, con NOTES_TEST_PG, el de PostgreSQL real.
func stores(t *testing.T) map[string]Store {
	out := map[string]Store{}
	fs, err := NewFileStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	out["file"] = fs
	if url := os.Getenv("NOTES_TEST_PG"); url != "" {
		pg, err := NewPgStore(context.Background(), url)
		if err != nil {
			t.Fatalf("postgres: %v", err)
		}
		ctx := context.Background()
		for _, q := range []string{"DELETE FROM hc_notes_obj", "DELETE FROM hc_notes_head", "DELETE FROM hc_notes_outbox"} {
			if _, err := pg.db.Exec(ctx, q); err != nil {
				t.Fatal(err)
			}
		}
		t.Cleanup(pg.Close)
		out["pg"] = pg
	}
	return out
}

func putPage(t *testing.T, tb *Table, s *sealer, id, title string, texts ...string) *Manifest {
	t.Helper()
	m, _, err := tb.Commit(context.Background(), testAcct, s, "edit", func(st *State) ([]Op, error) {
		p := Page{ID: id, Title: title}
		for i, tx := range texts {
			p.Blocks = append(p.Blocks, Block{ID: fmt.Sprintf("b%d", i), Type: "text", Rich: plain(tx)})
		}
		if err := normalizePage(&p, st.Pages[id], time.Now().UnixMilli()); err != nil {
			return nil, err
		}
		return []Op{{Op: "put_page", Page: &p}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestTableLifecycle(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			s := testSealer(t)
			tb := NewTable(st)
			m1 := putPage(t, tb, s, "p1", "Primera", "hola")
			if m1.Seq != 1 || len(m1.Deltas) != 1 || m1.Snapshot != "" {
				t.Fatalf("primer manifiesto: %+v", m1)
			}
			m2 := putPage(t, tb, s, "p1", "Primera v2", "hola mundo")
			if m2.Parent != m1.ID || m2.ParentHash != m1.Hash || len(m2.Deltas) != 2 {
				t.Fatalf("cadena rota: %+v", m2)
			}
			// Merge-on-read con una tabla nueva (sin caché): instantánea vacía + 2 deltas.
			_, state, err := NewTable(st).Load(ctx, testAcct, s)
			if err != nil || state.Pages["p1"].Title != "Primera v2" {
				t.Fatalf("lectura: %v %+v", err, state.Pages["p1"])
			}
			// Compactación automática al pasar compactAfter deltas.
			var last *Manifest
			for i := 0; i < compactAfter+2; i++ {
				last = putPage(t, tb, s, fmt.Sprintf("q%d", i), fmt.Sprintf("Página %d", i))
			}
			if last.Snapshot == "" || len(last.Deltas) > compactAfter {
				t.Fatalf("no compactó: deltas=%d snap=%q", len(last.Deltas), last.Snapshot)
			}
			_, state, err = NewTable(st).Load(ctx, testAcct, s)
			if err != nil || len(state.Pages) != compactAfter+3 {
				t.Fatalf("tras compactar: %v páginas=%d", err, len(state.Pages))
			}
			// Viaje en el tiempo: en m1 el título era el primero.
			old, err := tb.StateAt(ctx, testAcct, s, m1.ID)
			if err != nil || old.Pages["p1"].Title != "Primera" || len(old.Pages) != 1 {
				t.Fatalf("viaje en el tiempo: %v", err)
			}
			// Historial de una página.
			h, err := tb.History(ctx, testAcct, s, "p1", 50)
			if err != nil || len(h) != 2 || h[0].ID != m2.ID || h[1].ID != m1.ID {
				t.Fatalf("historial: %v %+v", err, h)
			}
			// Vuelta atrás de todo el espacio, sin perder la historia.
			rb, err := tb.Rollback(ctx, testAcct, s, m2.ID)
			if err != nil || rb.Parent != last.ID {
				t.Fatalf("rollback: %v", err)
			}
			_, state, _ = NewTable(st).Load(ctx, testAcct, s)
			if len(state.Pages) != 1 || state.Pages["p1"].Title != "Primera v2" {
				t.Fatalf("rollback no volvió: %d", len(state.Pages))
			}
			if hh, _ := tb.History(ctx, testAcct, s, "", 500); len(hh) < compactAfter+3 {
				t.Fatalf("la historia se perdió: %d", len(hh))
			}
		})
	}
}

func TestSnapshotIsolationConcurrentWriters(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			s := testSealer(t)
			// Dos tablas = dos procesos (sin caché compartida) escribiendo a la vez sobre la misma cuenta.
			tbs := []*Table{NewTable(st), NewTable(st)}
			var wg sync.WaitGroup
			errs := make(chan error, 40)
			for w := 0; w < 4; w++ {
				wg.Add(1)
				go func(w int) {
					defer wg.Done()
					for i := 0; i < 5; i++ {
						id := fmt.Sprintf("w%d-%d", w, i)
						_, _, err := tbs[w%2].Commit(context.Background(), testAcct, s, "edit", func(st *State) ([]Op, error) {
							p := Page{ID: id, Title: id}
							_ = normalizePage(&p, nil, 1)
							return []Op{{Op: "put_page", Page: &p}}, nil
						})
						if err != nil {
							errs <- err
						}
					}
				}(w)
			}
			wg.Wait()
			close(errs)
			for err := range errs {
				t.Fatalf("escritura concurrente: %v", err)
			}
			_, state, err := NewTable(st).Load(context.Background(), testAcct, s)
			if err != nil || len(state.Pages) != 20 {
				t.Fatalf("se perdieron escrituras: %v %d de 20", err, len(state.Pages))
			}
		})
	}
}

func TestTamperDetected(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			s := testSealer(t)
			tb := NewTable(st)
			m := putPage(t, tb, s, "p1", "Secreta", "texto")
			// Otra clave no abre nada.
			if _, _, err := NewTable(st).Load(ctx, testAcct, testSealer(t)); err == nil {
				t.Fatal("abrió con otra clave")
			}
			// Cambiar un byte del delta cifrado: GCM lo rechaza.
			key := "delta/" + m.Deltas[0].ID
			blob, _ := st.Get(ctx, testAcct, key)
			blob[len(blob)-1] ^= 1
			_ = st.Put(ctx, testAcct, key, blob)
			if _, _, err := NewTable(st).Load(ctx, testAcct, s); err == nil {
				t.Fatal("aceptó un delta alterado")
			}
			// Mover un objeto a otro nombre tampoco sirve (el nombre va en el AAD).
			snapKey := "delta/x-moved"
			_ = st.Put(ctx, testAcct, snapKey, blob)
			if _, err := tb.getSealed(ctx, testAcct, s, snapKey); err == nil {
				t.Fatal("abrió un objeto movido")
			}
		})
	}
}

func TestVacuum(t *testing.T) {
	st, _ := NewFileStore(t.TempDir())
	s := testSealer(t)
	tb := NewTable(st)
	clock := time.Now().Add(-2 * time.Hour)
	tb.now = func() time.Time { clock = clock.Add(time.Second); return clock }
	for i := 0; i < 40; i++ {
		putPage(t, tb, s, "p1", fmt.Sprintf("v%d", i))
	}
	ctx := context.Background()
	before, _ := st.List(ctx, testAcct, "")
	tb.now = time.Now
	n, err := tb.Vacuum(ctx, testAcct, s, 5)
	if err != nil || n == 0 {
		t.Fatalf("vacuum: %v %d", err, n)
	}
	after, _ := st.List(ctx, testAcct, "")
	if len(after) >= len(before) {
		t.Fatalf("no borró: %d → %d", len(before), len(after))
	}
	_, state, err := NewTable(st).Load(ctx, testAcct, s)
	if err != nil || state.Pages["p1"].Title != "v39" {
		t.Fatalf("vacuum rompió HEAD: %v", err)
	}
	h, _ := tb.History(ctx, testAcct, s, "p1", 100)
	if len(h) != 5 {
		t.Fatalf("esperaba 5 versiones retenidas, hay %d", len(h))
	}
	// Un objeto reciente no referenciado (escritura en curso) no se toca.
	_ = st.Put(ctx, testAcct, "delta/"+objID(time.Now()), []byte("x"))
	n2, _ := tb.Vacuum(ctx, testAcct, s, 5)
	if n2 != 0 {
		t.Fatalf("borró un objeto reciente: %d", n2)
	}
}

func TestNormalizePageCodesServerOnly(t *testing.T) {
	prev := &Page{ID: CodesPageID, Codes: []CodeRow{{Code: "K7Q-4MP"}, {Code: "ABC-DEF"}}, Created: 5}
	p := &Page{ID: CodesPageID, Codes: []CodeRow{{Code: "K7Q-4MP"}, {Code: "FAKE-99"}}}
	if err := normalizePage(p, prev, 10); err != nil {
		t.Fatal(err)
	}
	if len(p.Codes) != 1 || p.Codes[0].Code != "K7Q-4MP" || p.Kind != "codes" || p.Created != 5 {
		t.Fatalf("códigos: %+v", p)
	}
	bad := &Page{ID: "x", Blocks: []Block{{ID: "a", Type: "iframe"}}}
	if err := normalizePage(bad, nil, 1); err == nil || !strings.Contains(err.Error(), "tipo de bloque") {
		t.Fatalf("aceptó un bloque desconocido: %v", err)
	}
	img := &Page{ID: "i", Blocks: []Block{{ID: "a", Type: "image", URL: "data:image/webp;base64,UklGRg=="}, {ID: "b", Type: "image", URL: "data:text/html;base64,PHNjcmlwdD4="},
		{ID: "c", Type: "bookmark", URL: "data:image/png;base64,AAAA"}}}
	_ = normalizePage(img, nil, 1)
	if img.Blocks[0].URL == "" || img.Blocks[1].URL != "" || img.Blocks[2].URL != "" {
		t.Fatalf("imágenes en la nota: %+v", img.Blocks)
	}
	u := &Page{ID: "y", Blocks: []Block{{ID: "a", Type: "bookmark", URL: "http://inseguro.example"}}}
	_ = normalizePage(u, nil, 1)
	if u.Blocks[0].URL != "" {
		t.Fatal("aceptó un enlace http")
	}
}
