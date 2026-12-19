package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestFanOutAndCompetingConsumers(t *testing.T) {
	b := NewBus(nil)
	defer b.Close()
	var a, c atomic.Int64
	var mu sync.Mutex
	workers := map[int]bool{}
	gate := make(chan struct{})
	b.Subscribe("t", "a", 3, 1, time.Millisecond, func(ctx context.Context, ev Event) error {
		<-gate // los tres trabajadores quedan ocupados a la vez: prueba que compiten por la cola
		a.Add(1)
		return nil
	})
	b.Subscribe("t", "c", 1, 1, time.Millisecond, func(ctx context.Context, ev Event) error {
		c.Add(1)
		mu.Lock()
		workers[len(workers)] = true
		mu.Unlock()
		return nil
	})
	var waits []func() error
	for i := 0; i < 9; i++ {
		waits = append(waits, b.Publish(context.Background(), Event{Topic: "t"}))
	}
	time.Sleep(50 * time.Millisecond)
	if got := len(b.Stats()); got != 2 {
		t.Fatalf("suscriptores: %d", got)
	}
	close(gate)
	for _, w := range waits {
		if err := w(); err != nil {
			t.Fatal(err)
		}
	}
	if a.Load() != 9 || c.Load() != 9 {
		t.Fatalf("cada suscriptor debía recibir los 9: a=%d c=%d", a.Load(), c.Load())
	}
}

func TestRetryBackoffAndDLQ(t *testing.T) {
	var dead []string
	var mu sync.Mutex
	b := NewBus(func(sub string, ev Event, err error) { mu.Lock(); dead = append(dead, sub); mu.Unlock() })
	var slept []time.Duration
	b.sleep = func(_ context.Context, d time.Duration) error {
		mu.Lock()
		slept = append(slept, d)
		mu.Unlock()
		return nil
	}
	defer b.Close()
	var calls atomic.Int64
	b.Subscribe("t", "flaky", 1, 4, 10*time.Millisecond, func(ctx context.Context, ev Event) error {
		if calls.Add(1) < 3 {
			return errors.New("transitorio")
		}
		return nil
	})
	if err := b.Publish(context.Background(), Event{Topic: "t"})(); err != nil {
		t.Fatalf("debía recuperarse al tercer intento: %v", err)
	}
	if len(slept) != 2 {
		t.Fatalf("esperas: %v", slept)
	}
	b.Subscribe("u", "broken", 1, 3, 10*time.Millisecond, func(ctx context.Context, ev Event) error { return errors.New("siempre") })
	b.Subscribe("v", "poison", 1, 5, 10*time.Millisecond, func(ctx context.Context, ev Event) error { return errPermanent })
	if err := b.Publish(context.Background(), Event{Topic: "u"})(); err == nil {
		t.Fatal("debía fallar")
	}
	before := len(slept)
	if err := b.Publish(context.Background(), Event{Topic: "v"})(); err == nil {
		t.Fatal("debía fallar")
	}
	if len(slept) != before {
		t.Fatal("un error permanente no se reintenta")
	}
	if len(dead) != 2 || dead[0] != "broken" || dead[1] != "poison" {
		t.Fatalf("DLQ: %v", dead)
	}
}

func TestBackoffBounds(t *testing.T) {
	for attempt := 0; attempt < 12; attempt++ {
		for i := 0; i < 50; i++ {
			d := Backoff(100*time.Millisecond, attempt, 2*time.Second)
			hi := 100 * time.Millisecond << attempt
			if hi > 2*time.Second || hi <= 0 {
				hi = 2 * time.Second
			}
			if d < 100*time.Millisecond || d > hi+100*time.Millisecond {
				t.Fatalf("intento %d: %v fuera de [base, %v]", attempt, d, hi)
			}
		}
	}
}

func TestSagaCompensation(t *testing.T) {
	var log []string
	step := func(name string, fail bool) SagaStep {
		return SagaStep{Name: name,
			Do: func(context.Context) error {
				log = append(log, "do:"+name)
				if fail {
					return errors.New("boom")
				}
				return nil
			},
			Undo: func(context.Context) error { log = append(log, "undo:"+name); return nil }}
	}
	err := RunSaga(context.Background(), []SagaStep{step("a", false), step("b", false), step("c", true), step("d", false)})
	var se *SagaError
	if !errors.As(err, &se) || se.Step != "c" {
		t.Fatalf("saga: %v", err)
	}
	want := []string{"do:a", "do:b", "do:c", "undo:b", "undo:a"}
	if len(log) != len(want) {
		t.Fatalf("orden: %v", log)
	}
	for i := range want {
		if log[i] != want[i] {
			t.Fatalf("orden: %v", log)
		}
	}
}

// sealOutbox hace lo mismo que notesOutboxPush en PHP (la prueba con PHP de verdad está en tests/test_notes_engine.py).
func sealOutbox(s *sealer, acct string, v any) string {
	raw, _ := json.Marshal(v)
	return base64.StdEncoding.EncodeToString(s.seal(raw, "hashcod-notes-outbox|v1|"+acct))
}

func TestOutboxDrainToCodesPage(t *testing.T) {
	for name, st := range stores(t) {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			s := testSealer(t)
			e := NewEngine(st, Tools{})
			defer e.bus.Close()
			_ = st.PushOutbox(ctx, testAcct, "code.issued", sealOutbox(s, testAcct, codeIssued{Code: "K7Q-4MP", Names: []string{"a.pdf"}, Count: 1, Bytes: 10, At: 1}))
			_ = st.PushOutbox(ctx, testAcct, "code.issued", sealOutbox(s, testAcct, codeIssued{Code: "K7Q-4MP", Count: 1, At: 2})) // repetido
			_ = st.PushOutbox(ctx, testAcct, "code.issued", sealOutbox(s, testAcct, codeIssued{Code: "ZZZ-222", Count: 2, At: 3}))
			_ = st.PushOutbox(ctx, testAcct, "code.issued", "no-es-base64!!")                                                 // veneno → DLQ
			_ = st.PushOutbox(ctx, testAcct, "code.issued", sealOutbox(testSealer(t), testAcct, codeIssued{Code: "AAA-333"})) // otra clave → DLQ
			n, err := e.Drain(ctx, testAcct, s)
			if err != nil || n != 3 {
				t.Fatalf("drain: %v aplicados=%d", err, n)
			}
			_, state, _ := e.table.Load(ctx, testAcct, s)
			cp := state.Pages[CodesPageID]
			if cp == nil || len(cp.Codes) != 2 || cp.Codes[0].Code != "ZZZ-222" || cp.Codes[1].Names[0] != "a.pdf" {
				t.Fatalf("página de códigos: %+v", cp)
			}
			dlq, _ := st.List(ctx, testAcct, "dlq/")
			if len(dlq) != 2 {
				t.Fatalf("DLQ: %v", dlq)
			}
			if left, _ := st.ClaimOutbox(ctx, testAcct, 10); len(left) != 0 {
				t.Fatalf("quedaron eventos: %d", len(left))
			}
			// El navegador no puede inventar códigos al guardar la página.
			p := *cp
			p.Codes = append(p.Codes, CodeRow{Code: "FAK-E99"})
			if err := normalizePage(&p, cp, 9); err != nil || len(p.Codes) != 2 {
				t.Fatalf("códigos inventados: %v %d", err, len(p.Codes))
			}
		})
	}
}

func TestOutboxRetryLater(t *testing.T) {
	st, _ := NewFileStore(t.TempDir())
	ctx := context.Background()
	_ = st.PushOutbox(ctx, testAcct, "code.issued", "x")
	it, _ := st.ClaimOutbox(ctx, testAcct, 5)
	if len(it) != 1 {
		t.Fatal("no reservó")
	}
	if again, _ := st.ClaimOutbox(ctx, testAcct, 5); len(again) != 0 {
		t.Fatal("otro consumidor vio el evento reservado")
	}
	_ = st.RetryOutbox(ctx, testAcct, it[0].ID, 1, time.Now().Add(time.Hour))
	if again, _ := st.ClaimOutbox(ctx, testAcct, 5); len(again) != 0 {
		t.Fatal("se reintentó antes de tiempo")
	}
}
