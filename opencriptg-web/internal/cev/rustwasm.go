package cev

// Motor Rust (RustCrypto) ejecutado DENTRO del proceso Go con wazero (runtime WebAssembly en Go
// puro, sin cgo). Así CEV-Verify comprueba cada registro con una segunda implementación
// independiente sin que las claves derivadas salgan del servidor local hacia la ventana.

import (
	"context"
	"errors"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

type RustEngine struct {
	mu  sync.Mutex
	mod api.Module
}

func NewRustEngine(wasm []byte) (*RustEngine, error) {
	ctx := context.Background()
	rt := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfigInterpreter())
	mod, err := rt.InstantiateWithConfig(ctx, wasm, wazero.NewModuleConfig().WithName("cev_rust"))
	if err != nil {
		return nil, errors.New("no se pudo cargar cev_rust.wasm: " + err.Error())
	}
	return &RustEngine{mod: mod}, nil
}

func (r *RustEngine) call(name string, args ...uint64) (int32, error) {
	fn := r.mod.ExportedFunction(name)
	if fn == nil {
		return 0, errors.New("función WASM ausente: " + name)
	}
	res, err := fn.Call(context.Background(), args...)
	if err != nil {
		return 0, err
	}
	if len(res) == 0 {
		return 0, nil
	}
	return int32(uint32(res[0])), nil
}

// put copia b a la memoria WASM y devuelve el puntero y la longitud reservada.
func (r *RustEngine) put(b []byte) (uint32, uint32, error) {
	n := uint32(len(b))
	if n == 0 {
		n = 1
	}
	p, err := r.call("cev_alloc", uint64(n))
	if err != nil {
		return 0, 0, err
	}
	if len(b) > 0 && !r.mod.Memory().Write(uint32(p), b) {
		return 0, 0, errors.New("memoria WASM insuficiente")
	}
	return uint32(p), n, nil
}

func (r *RustEngine) free(p, n uint32) { _, _ = r.call("cev_free", uint64(p), uint64(n)) }

// wipe borra un búfer de la memoria WASM (las claves no deben quedar residentes).
func (r *RustEngine) wipe(p, n uint32) { r.mod.Memory().Write(p, make([]byte, n)) }

// GCMOpen verifica (C‖T) con AES-256-GCM de RustCrypto. No devuelve el texto plano.
func (r *RustEngine) GCMOpen(key, nonce, aad, ctTag []byte) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	bufs := [][]byte{key, nonce, aad, ctTag, make([]byte, len(ctTag))}
	ptrs := make([]uint32, len(bufs))
	sizes := make([]uint32, len(bufs))
	defer func() {
		for i := range ptrs {
			if ptrs[i] != 0 {
				r.wipe(ptrs[i], sizes[i])
				r.free(ptrs[i], sizes[i])
			}
		}
	}()
	for i, b := range bufs {
		p, n, err := r.put(b)
		if err != nil {
			return false, err
		}
		ptrs[i], sizes[i] = p, n
	}
	rc, err := r.call("cev_gcm_open", uint64(ptrs[0]), uint64(ptrs[1]), uint64(ptrs[2]), uint64(len(aad)), uint64(ptrs[3]), uint64(len(ctTag)), uint64(ptrs[4]))
	if err != nil {
		return false, err
	}
	return rc >= 0, nil
}

// AnalysisBytes calcula B = HMAC_{K_A}(msg) ‖ … con RustCrypto.
func (r *RustEngine) AnalysisBytes(ka, msg []byte, n int) ([]byte, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	pk, sk, err := r.put(ka)
	if err != nil {
		return nil, err
	}
	defer func() { r.wipe(pk, sk); r.free(pk, sk) }()
	pm, sm, err := r.put(msg)
	if err != nil {
		return nil, err
	}
	defer r.free(pm, sm)
	po, so, err := r.put(make([]byte, n))
	if err != nil {
		return nil, err
	}
	defer r.free(po, so)
	if rc, err := r.call("cev_analysis_bytes", uint64(pk), uint64(pm), uint64(len(msg)), uint64(po), uint64(n)); err != nil || rc != 0 {
		return nil, errors.New("Rust: error en HMAC")
	}
	out, ok := r.mod.Memory().Read(po, uint32(n))
	if !ok {
		return nil, errors.New("memoria WASM")
	}
	return append([]byte(nil), out...), nil
}
