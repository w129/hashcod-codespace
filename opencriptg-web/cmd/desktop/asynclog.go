package main

import (
	"io"
)

// asyncWriter escribe los registros en segundo plano: si la consola se pausa, el servidor no se bloquea.
type asyncWriter struct{ ch chan []byte }

func newAsyncWriter(w io.Writer) *asyncWriter {
	a := &asyncWriter{ch: make(chan []byte, 256)}
	go func() {
		for b := range a.ch {
			_, _ = w.Write(b)
		}
	}()
	return a
}

func (a *asyncWriter) Write(p []byte) (int, error) {
	b := append([]byte(nil), p...)
	select {
	case a.ch <- b:
	default: // consola congelada y búfer lleno: se descarta la línea en vez de detener el programa
	}
	return len(p), nil
}
