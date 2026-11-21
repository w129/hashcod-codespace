package cipherline

// VTracer (visioncortex 0.8.10 / vtracer 0.6.5, MIT) compilado a WebAssembly y ejecutado con wazero.
// Traza las siluetas de las masas oscuras; sus curvas se convierten en trazos CSG de la capa «silueta».

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

type VTracer struct {
	mu  sync.Mutex
	mod api.Module
}

func NewVTracer(wasm []byte) (*VTracer, error) {
	ctx := context.Background()
	rt := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfigInterpreter())
	mod, err := rt.InstantiateWithConfig(ctx, wasm, wazero.NewModuleConfig().WithName("vtracer"))
	if err != nil {
		return nil, errors.New("no se pudo cargar vtracer_wasm.wasm: " + err.Error())
	}
	return &VTracer{mod: mod}, nil
}

// Trace devuelve el SVG de VTracer para la rejilla (tinta = oscuro).
func (v *VTracer) Trace(g *Grid, speckle int) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	ctx := context.Background()
	rgba := make([]byte, g.W*g.H*4)
	for i, l := range g.V {
		c := byte(255)
		if l < 0.42 {
			c = 0
		}
		rgba[i*4], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = c, c, c, 255
	}
	res, err := v.mod.ExportedFunction("vt_alloc").Call(ctx, uint64(len(rgba)))
	if err != nil {
		return "", err
	}
	p := uint32(res[0])
	defer v.mod.ExportedFunction("vt_free").Call(ctx, uint64(p), uint64(len(rgba)))
	if !v.mod.Memory().Write(p, rgba) {
		return "", errors.New("memoria WASM insuficiente")
	}
	res, err = v.mod.ExportedFunction("vt_trace").Call(ctx, uint64(p), uint64(g.W), uint64(g.H), uint64(speckle), 60, api.EncodeF64(4), 45)
	if err != nil {
		return "", err
	}
	n := uint32(res[0])
	op, err := v.mod.ExportedFunction("vt_out_ptr").Call(ctx)
	if err != nil {
		return "", err
	}
	b, ok := v.mod.Memory().Read(uint32(op[0]), n)
	if !ok {
		return "", errors.New("lectura WASM")
	}
	return string(b), nil
}

var (
	reVTPath = regexp.MustCompile(`<path d="([^"]*)"[^>]*?transform="translate\(([-\d.]+),([-\d.]+)\)"`)
	reVTTok  = regexp.MustCompile(`[MLCZ]|-?\d+(?:\.\d+)?`)
)

// AddVTracer convierte las curvas del SVG de VTracer en trazos de la capa «silueta».
func (a *Art) AddVTracer(svg string, s float64, width float64) int {
	n0 := len(a.Strokes)
	for _, m := range reVTPath.FindAllStringSubmatch(svg, -1) {
		tx, _ := strconv.ParseFloat(m[2], 64)
		ty, _ := strconv.ParseFloat(m[3], 64)
		tok := reVTTok.FindAllString(m[1], -1)
		var cur, start Pt
		var nums []float64
		op := ""
		pt := func(i int) Pt { return Pt{(nums[i] + tx) / s, (nums[i+1] + ty) / s} }
		flush := func() {
			switch op {
			case "M":
				if len(nums) >= 2 {
					cur = pt(0)
					start = cur
				}
			case "L":
				for k := 0; k+1 < len(nums); k += 2 {
					q := pt(k)
					a.Line("silueta", width, cur, q)
					cur = q
				}
			case "C":
				for k := 0; k+5 < len(nums); k += 6 {
					q := pt(k + 4)
					a.Add("silueta", width, [4]Pt{cur, pt(k), pt(k + 2), q})
					cur = q
				}
			case "Z":
				if dist(cur, start) > 0.3 {
					a.Line("silueta", width, cur, start)
				}
				cur = start
			}
			nums = nums[:0]
		}
		for _, t := range tok {
			if len(t) == 1 && (t == "M" || t == "L" || t == "C" || t == "Z") {
				flush()
				op = t
				continue
			}
			f, _ := strconv.ParseFloat(t, 64)
			nums = append(nums, f)
		}
		flush()
	}
	return len(a.Strokes) - n0
}
