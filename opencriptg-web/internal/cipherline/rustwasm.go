package cipherline

// Verificador Rust (RustCrypto) ejecutado dentro del proceso Go con wazero: recalcula d_i y V̂ de cada
// trazo y la raíz Merkle con una implementación independiente.

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"math"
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
	rt := wazero.NewRuntime(ctx) // compilado: verificar miles de trazos en el intérprete tardaría segundos
	mod, err := rt.InstantiateWithConfig(ctx, wasm, wazero.NewModuleConfig().WithName("cipherline_rust"))
	if err != nil {
		return nil, errors.New("no se pudo cargar cipherline_rust.wasm: " + err.Error())
	}
	return &RustEngine{mod: mod}, nil
}

type RustCheck struct {
	Available bool    `json:"available"`
	Verified  bool    `json:"verified"`
	HMACOK    int     `json:"hmacOk"`
	VHatMax   float64 `json:"vhatMaxErr"`
	Root      string  `json:"root"`
	RootOK    bool    `json:"rootOk"`
	Error     string  `json:"error,omitempty"`
}

// Check verifica la obra completa en un solo lote.
func (r *RustEngine) Check(a *Art) RustCheck {
	c := RustCheck{Available: true}
	r.mu.Lock()
	defer r.mu.Unlock()
	var canon []byte
	for _, s := range a.Strokes {
		cs := s.Canonical()
		canon = binary.LittleEndian.AppendUint32(canon, uint32(len(cs)))
		canon = append(canon, cs...)
	}
	n := len(a.Strokes)
	ctx := context.Background()
	alloc, free, batch := r.mod.ExportedFunction("cl_alloc"), r.mod.ExportedFunction("cl_free"), r.mod.ExportedFunction("cl_batch")
	put := func(b []byte) (uint32, uint32, error) {
		sz := uint32(max(len(b), 1))
		res, err := alloc.Call(ctx, uint64(sz))
		if err != nil {
			return 0, 0, err
		}
		p := uint32(res[0])
		if len(b) > 0 && !r.mod.Memory().Write(p, b) {
			return 0, 0, errors.New("memoria WASM insuficiente")
		}
		return p, sz, nil
	}
	type buf struct{ p, n uint32 }
	var bufs []buf
	defer func() {
		for _, b := range bufs {
			r.mod.Memory().Write(b.p, make([]byte, b.n)) // la clave no queda residente
			_, _ = free.Call(ctx, uint64(b.p), uint64(b.n))
		}
	}()
	in := [][]byte{a.KD, []byte(a.P.ArtID), canon, make([]byte, n*56+32)}
	ptr := make([]uint32, len(in))
	for i, b := range in {
		p, sz, err := put(b)
		if err != nil {
			c.Error = err.Error()
			return c
		}
		ptr[i] = p
		bufs = append(bufs, buf{p, sz})
	}
	res, err := batch.Call(ctx, uint64(ptr[0]), uint64(ptr[1]), uint64(len(a.P.ArtID)), uint64(a.P.Version), uint64(n), uint64(ptr[2]), uint64(len(canon)),
		api.EncodeF64(a.P.Bases[0]), api.EncodeF64(a.P.Bases[1]), api.EncodeF64(a.P.Bases[2]), uint64(ptr[3]))
	if err != nil || int32(uint32(res[0])) != 0 {
		c.Error = "cl_batch falló"
		return c
	}
	out, ok := r.mod.Memory().Read(ptr[3], uint32(n*56+32))
	if !ok {
		c.Error = "lectura WASM"
		return c
	}
	for i, s := range a.Strokes {
		if string(out[i*32:i*32+32]) == string(s.D[:]) {
			c.HMACOK++
		}
		for k := 0; k < 3; k++ {
			v := math.Float64frombits(binary.LittleEndian.Uint64(out[n*32+i*24+k*8:]))
			c.VHatMax = math.Max(c.VHatMax, math.Abs(v-s.V[k]))
		}
	}
	c.Root = hex.EncodeToString(out[n*56:])
	c.RootOK = c.Root == hex.EncodeToString(a.Root[:])
	c.Verified = c.RootOK && c.HMACOK == n && c.VHatMax < 1e-12
	return c
}
