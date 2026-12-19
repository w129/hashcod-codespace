package main

// Estrategias de eventos del motor:
//   - Bandeja de salida (outbox): el gateway de Rust deja un evento por cada código de Hashcod Send (/api/notes/internal/code); el motor lo recoge.
//   - Pub/Sub con reparto (fan-out): un evento llega a cada suscriptor (escritor de Códigos, estadísticas, índice de búsqueda).
//   - Consumidores que compiten: cada suscriptor tiene varios trabajadores leyendo la misma cola; cada entrega la toma uno.
//   - Reintentos con espera exponencial (y algo de azar) y cola de mensajes muertos (DLQ) cuando se agotan.
//   - Saga orquestada con compensación: la exportación (instantánea → auditoría → render) deshace sus pasos si uno falla.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"time"
)

type Event struct {
	Topic string
	Acct  string
	Code  *CodeRow
	Pages []string
	seal  *sealer // solo en memoria, mientras dura la petición de la cuenta; nunca se guarda
}

type Handler func(ctx context.Context, ev Event) error

type delivery struct {
	ctx  context.Context
	ev   Event
	done func(error)
}

type subscriber struct {
	name        string
	topic       string
	h           Handler
	q           chan delivery
	maxAttempts int
	base        time.Duration
	dead        func(sub string, ev Event, err error)
	processed   atomic.Int64
	retried     atomic.Int64
	failed      atomic.Int64
}

type Bus struct {
	mu    sync.RWMutex
	subs  map[string][]*subscriber
	dead  func(sub string, ev Event, err error)
	wg    sync.WaitGroup
	sleep func(context.Context, time.Duration) error
}

func NewBus(dead func(sub string, ev Event, err error)) *Bus {
	return &Bus{subs: map[string][]*subscriber{}, dead: dead, sleep: sleepCtx}
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// Backoff exponencial con azar completo ("full jitter"): espera al azar entre base y base·2^intento, con tope.
func Backoff(base time.Duration, attempt int, max time.Duration) time.Duration {
	d := base << attempt
	if d <= 0 || d > max {
		d = max
	}
	return base + time.Duration(rand.Int64N(int64(d-base)+1))
}

// Subscribe agrega un suscriptor con workers trabajadores que compiten por su cola.
func (b *Bus) Subscribe(topic, name string, workers, maxAttempts int, base time.Duration, h Handler) *subscriber {
	s := &subscriber{name: name, topic: topic, h: h, q: make(chan delivery, 256), maxAttempts: maxAttempts, base: base, dead: b.dead}
	b.mu.Lock()
	b.subs[topic] = append(b.subs[topic], s)
	b.mu.Unlock()
	for i := 0; i < workers; i++ {
		b.wg.Add(1)
		go func() {
			defer b.wg.Done()
			for d := range s.q {
				d.done(b.run(s, d))
			}
		}()
	}
	return s
}

func (b *Bus) run(s *subscriber, d delivery) (err error) {
	for attempt := 0; attempt < s.maxAttempts; attempt++ {
		if attempt > 0 {
			s.retried.Add(1)
			if e := b.sleep(d.ctx, Backoff(s.base, attempt-1, 2*time.Second)); e != nil {
				err = e
				break
			}
		}
		err = func() (e error) {
			defer func() {
				if r := recover(); r != nil {
					e = fmt.Errorf("pánico en %s: %v", s.name, r)
				}
			}()
			return s.h(d.ctx, d.ev)
		}()
		if err == nil {
			s.processed.Add(1)
			return nil
		}
		if errors.Is(err, errPermanent) {
			break
		}
	}
	s.failed.Add(1)
	if s.dead != nil {
		s.dead(s.name, d.ev, err)
	}
	return err
}

// errPermanent: reintentar no ayuda (datos inválidos); va directo a la DLQ.
var errPermanent = errors.New("permanente")

// Publish reparte el evento a todos los suscriptores del tema y devuelve una función que espera a que todos terminen
// (con el primer error, si hubo).
func (b *Bus) Publish(ctx context.Context, ev Event) func() error {
	b.mu.RLock()
	subs := append([]*subscriber(nil), b.subs[ev.Topic]...)
	b.mu.RUnlock()
	var wg sync.WaitGroup
	var mu sync.Mutex
	var first error
	for _, s := range subs {
		wg.Add(1)
		d := delivery{ctx: ctx, ev: ev, done: func(err error) {
			if err != nil {
				mu.Lock()
				if first == nil {
					first = fmt.Errorf("%s: %w", s.name, err)
				}
				mu.Unlock()
			}
			wg.Done()
		}}
		select {
		case s.q <- d:
		case <-ctx.Done():
			d.done(ctx.Err())
		}
	}
	return func() error { wg.Wait(); return first }
}

// Close cierra las colas y espera a los trabajadores.
func (b *Bus) Close() {
	b.mu.Lock()
	for _, subs := range b.subs {
		for _, s := range subs {
			close(s.q)
		}
	}
	b.subs = map[string][]*subscriber{}
	b.mu.Unlock()
	b.wg.Wait()
}

type SubStats struct {
	Name      string `json:"name"`
	Topic     string `json:"topic"`
	Processed int64  `json:"processed"`
	Retried   int64  `json:"retried"`
	Failed    int64  `json:"failed"`
	Queued    int    `json:"queued"`
}

func (b *Bus) Stats() []SubStats {
	b.mu.RLock()
	defer b.mu.RUnlock()
	var out []SubStats
	for _, subs := range b.subs {
		for _, s := range subs {
			out = append(out, SubStats{s.name, s.topic, s.processed.Load(), s.retried.Load(), s.failed.Load(), len(s.q)})
		}
	}
	return out
}

// ---- Saga ----

type SagaStep struct {
	Name string
	Do   func(ctx context.Context) error
	Undo func(ctx context.Context) error // puede ser nil
}

type SagaError struct {
	Step        string
	Err         error
	Compensated []string
	CompensErrs []error
}

func (e *SagaError) Error() string { return fmt.Sprintf("saga: falló «%s»: %v", e.Step, e.Err) }
func (e *SagaError) Unwrap() error { return e.Err }

// RunSaga ejecuta los pasos en orden; si uno falla, deshace los ya hechos en orden inverso.
func RunSaga(ctx context.Context, steps []SagaStep) error {
	done := make([]SagaStep, 0, len(steps))
	for _, st := range steps {
		if err := st.Do(ctx); err != nil {
			se := &SagaError{Step: st.Name, Err: err}
			for i := len(done) - 1; i >= 0; i-- {
				if done[i].Undo == nil {
					continue
				}
				if uerr := done[i].Undo(context.WithoutCancel(ctx)); uerr != nil {
					se.CompensErrs = append(se.CompensErrs, uerr)
				}
				se.Compensated = append(se.Compensated, done[i].Name)
			}
			return se
		}
		done = append(done, st)
	}
	return nil
}

// ---- Bandeja de salida ----

const outboxMaxAttempts = 6

type codeIssued struct {
	Code    string   `json:"code"`
	Names   []string `json:"names"`
	Count   int      `json:"count"`
	Bytes   int64    `json:"bytes"`
	Expires int64    `json:"expires"`
	At      int64    `json:"at"`
}

// Drain recoge los eventos pendientes de la cuenta (con su clave, que solo existe durante su petición), los publica y
// confirma, reintenta más tarde o manda a la DLQ cada uno.
func (e *Engine) Drain(ctx context.Context, acct string, s *sealer) (int, error) {
	items, err := e.store.ClaimOutbox(ctx, acct, 50)
	if err != nil || len(items) == 0 {
		return 0, err
	}
	applied := 0
	for _, it := range items {
		err := e.handleOutbox(ctx, acct, s, it)
		switch {
		case err == nil:
			applied++
			if aerr := e.store.AckOutbox(ctx, acct, it.ID); aerr != nil {
				log.Printf("outbox ack: %v", aerr)
			}
		case errors.Is(err, errPermanent) || it.Attempts+1 >= outboxMaxAttempts:
			if derr := e.store.DeadOutbox(ctx, acct, it, err.Error()); derr != nil {
				log.Printf("outbox dlq: %v", derr)
			}
		default:
			next := time.Now().Add(Backoff(5*time.Second, it.Attempts, 10*time.Minute))
			if rerr := e.store.RetryOutbox(ctx, acct, it.ID, it.Attempts+1, next); rerr != nil {
				log.Printf("outbox retry: %v", rerr)
			}
		}
	}
	return applied, nil
}

func (e *Engine) handleOutbox(ctx context.Context, acct string, s *sealer, it OutboxItem) error {
	if it.Kind != "code.issued" {
		return fmt.Errorf("%w: tipo de evento desconocido %q", errPermanent, it.Kind)
	}
	plain, err := s.openOutbox(acct, it.Payload)
	if err != nil {
		return fmt.Errorf("%w: no se pudo abrir el evento", errPermanent)
	}
	var c codeIssued
	if err := json.Unmarshal(plain, &c); err != nil || !codeRe.MatchString(c.Code) {
		return fmt.Errorf("%w: evento inválido", errPermanent)
	}
	names := make([]string, 0, len(c.Names))
	for i, n := range c.Names {
		if i >= 20 {
			break
		}
		names = append(names, clipRunes(n, 200))
	}
	row := &CodeRow{Code: c.Code, Names: names, Count: c.Count, Bytes: c.Bytes, Expires: c.Expires, Created: c.At}
	wctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	return e.bus.Publish(wctx, Event{Topic: "code.issued", Acct: acct, Code: row, seal: s})()
}
