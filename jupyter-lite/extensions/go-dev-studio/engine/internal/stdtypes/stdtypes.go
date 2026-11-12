// Package stdtypes holds the bundle of standard-library type information (see cmd/stdgen) and a go/types importer over it.
// Packages are decoded on first import only, so the browser pays only for what a file actually uses.
package stdtypes

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"go/token"
	"go/types"
	"io"
	"sort"
	"sync"

	"golang.org/x/tools/go/gcexportdata"
)

// Entry is one package of the bundle.
type Entry struct {
	Path     string
	Name     string
	Public   bool   // importable by user code (not internal/ or vendor/)
	Synopsis string // first sentence of the package documentation
	Data     []byte // gcexportdata
}

// Encode writes entries as: count, then for each: path, name, public, synopsis, data (uvarint-length-prefixed).
func Encode(w io.Writer, entries []Entry) error {
	bw := bufio.NewWriter(w)
	put := func(b []byte) {
		var n [binary.MaxVarintLen64]byte
		bw.Write(n[:binary.PutUvarint(n[:], uint64(len(b)))])
		bw.Write(b)
	}
	var n [binary.MaxVarintLen64]byte
	bw.Write(n[:binary.PutUvarint(n[:], uint64(len(entries)))])
	for _, e := range entries {
		put([]byte(e.Path))
		put([]byte(e.Name))
		if e.Public {
			bw.WriteByte(1)
		} else {
			bw.WriteByte(0)
		}
		put([]byte(e.Synopsis))
		put(e.Data)
	}
	return bw.Flush()
}

// Decode reads what Encode wrote.
func Decode(data []byte) ([]Entry, error) {
	r := bytes.NewReader(data)
	count, err := binary.ReadUvarint(r)
	if err != nil {
		return nil, err
	}
	get := func() ([]byte, error) {
		l, err := binary.ReadUvarint(r)
		if err != nil {
			return nil, err
		}
		if l > uint64(r.Len()) {
			return nil, errors.New("stdtypes: truncated bundle")
		}
		b := make([]byte, l)
		_, err = io.ReadFull(r, b)
		return b, err
	}
	out := make([]Entry, 0, count)
	for i := uint64(0); i < count; i++ {
		var e Entry
		p, err := get()
		if err != nil {
			return nil, err
		}
		nm, err := get()
		if err != nil {
			return nil, err
		}
		pub, err := r.ReadByte()
		if err != nil {
			return nil, err
		}
		syn, err := get()
		if err != nil {
			return nil, err
		}
		d, err := get()
		if err != nil {
			return nil, err
		}
		e.Path, e.Name, e.Public, e.Synopsis, e.Data = string(p), string(nm), pub == 1, string(syn), d
		out = append(out, e)
	}
	return out, nil
}

// Universe is the decoded bundle shared by every analysis: one FileSet and one package map, filled lazily.
type Universe struct {
	mu      sync.Mutex
	fset    *token.FileSet
	entries map[string]*Entry
	pkgs    map[string]*types.Package
}

// NewUniverse indexes a decoded bundle.
func NewUniverse(entries []Entry) *Universe {
	u := &Universe{fset: token.NewFileSet(), entries: map[string]*Entry{}, pkgs: map[string]*types.Package{}}
	for i := range entries {
		u.entries[entries[i].Path] = &entries[i]
	}
	return u
}

// Import implements types.Importer for standard-library paths.
func (u *Universe) Import(path string) (*types.Package, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.load(path)
}

func (u *Universe) load(path string) (*types.Package, error) {
	if path == "unsafe" {
		return types.Unsafe, nil
	}
	if p, ok := u.pkgs[path]; ok && p.Complete() {
		return p, nil
	}
	e, ok := u.entries[path]
	if !ok {
		return nil, fmt.Errorf("el paquete %q no es de la biblioteca estándar", path)
	}
	p, err := gcexportdata.Read(bytes.NewReader(e.Data), u.fset, u.pkgs, path)
	if err != nil {
		return nil, fmt.Errorf("%s: %v", path, err)
	}
	return p, nil
}

// Has reports whether path is a standard-library package.
func (u *Universe) Has(path string) bool { _, ok := u.entries[path]; return ok }

// Package describes an importable standard package.
type Package struct{ Path, Name, Synopsis string }

// Public lists the packages user code may import, sorted by path.
func (u *Universe) Public() []Package {
	var out []Package
	for _, e := range u.entries {
		if e.Public {
			out = append(out, Package{e.Path, e.Name, e.Synopsis})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}
