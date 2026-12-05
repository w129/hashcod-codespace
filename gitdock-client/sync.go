package main

// Sincronización en los dos sentidos entre una carpeta de .md y la bóveda de GitDock en Hashcod.
//
// Para cada recurso se guarda la huella (sha256 del texto con saltos LF, como la calcula el servidor) que tenían los dos lados la
// última vez que quedaron iguales: la «base». Con ella se sabe quién cambió:
//   local = remoto            → al día
//   solo cambió lo local      → se sube (PUT)
//   solo cambió lo remoto     → se baja
//   cambiaron los dos         → gana este equipo (se sube) y la versión remota se guarda en .gitdock/conflictos/
//   borrado aquí, remoto igual a la base → se borra en Hashcod; borrado allá, local igual a la base → se borra aquí
//   sin base (primera vez)    → nunca se borra nada: lo que falta de un lado se copia al otro

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
)

const maxBody = 256 * 1024

type stateEntry struct {
	File string `json:"file"`
	SHA  string `json:"sha"`
}

type syncState struct {
	Version int                   `json:"version"`
	IDs     map[string]stateEntry `json:"ids"`
}

type report struct {
	Uploaded     []string `json:"subidos"`
	Downloaded   []string `json:"bajados"`
	DeletedHere  []string `json:"borrados_aqui"`
	DeletedThere []string `json:"borrados_en_hashcod"`
	Conflicts    []string `json:"conflictos"`
	Skipped      []string `json:"omitidos"`
	Same         int      `json:"al_dia"`
}

func (r report) changed() bool {
	return len(r.Uploaded)+len(r.Downloaded)+len(r.DeletedHere)+len(r.DeletedThere)+len(r.Conflicts) > 0
}

func lf(s string) string { return strings.ReplaceAll(s, "\r\n", "\n") }

func sum(s string) string { h := sha256.Sum256([]byte(lf(s))); return hex.EncodeToString(h[:]) }

var accents = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n", "à", "a", "è", "e", "ì", "i", "ò", "o", "ù", "u", "ç", "c")
var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

// slug: el nombre del archivo → id del protocolo (^[a-z0-9][a-z0-9-]{1,79}$), igual que gdSlug() del servidor.
func slug(name string) string {
	s := strings.TrimSuffix(strings.TrimSuffix(filepath.Base(name), ".md"), ".markdown")
	s = accents.Replace(strings.ToLower(s))
	s = strings.Trim(nonSlug.ReplaceAllString(s, "-"), "-")
	if len(s) > 80 {
		s = strings.TrimRight(s[:80], "-")
	}
	if len(s) < 2 {
		h := sha256.Sum256([]byte(name))
		s = "recurso-" + s
		if s == "recurso-" {
			s += hex.EncodeToString(h[:3])
		}
	}
	return s
}

var frontName = regexp.MustCompile(`(?mi)^(?:name|title):\s*["']?(.+?)["']?\s*$`)
var heading = regexp.MustCompile(`(?m)^#{1,3}\s+(.+?)\s*#*\s*$`)

// title: «name:» de la cabecera YAML, o el primer título, o el nombre del archivo (lo mismo que el botón del editor).
func title(file, body string) string {
	body = lf(body)
	rest := body
	if strings.HasPrefix(body, "---\n") {
		if end := strings.Index(body[4:], "\n---"); end >= 0 {
			if m := frontName.FindStringSubmatch(body[4 : 4+end]); m != nil {
				return clip(m[1])
			}
			rest = body[4+end+4:]
		}
	}
	if m := heading.FindStringSubmatch(rest); m != nil {
		return clip(m[1])
	}
	t := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
	if strings.TrimSpace(t) == "" {
		t = "Documento"
	}
	return clip(t)
}

func clip(s string) string {
	s = strings.TrimFunc(s, unicode.IsSpace)
	if r := []rune(s); len(r) > 200 {
		s = string(r[:200])
	}
	return s
}

func statePath(dir string) string { return filepath.Join(dir, ".gitdock", "estado.json") }

func loadState(dir string) syncState {
	st := syncState{Version: 1, IDs: map[string]stateEntry{}}
	if raw, err := os.ReadFile(statePath(dir)); err == nil {
		_ = json.Unmarshal(raw, &st)
		if st.IDs == nil {
			st.IDs = map[string]stateEntry{}
		}
	}
	return st
}

func saveState(dir string, st syncState) error {
	if err := os.MkdirAll(filepath.Dir(statePath(dir)), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(st, "", "  ")
	tmp := statePath(dir) + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, statePath(dir))
}

type localFile struct {
	name string // nombre dentro de la carpeta
	body string
	sha  string
}

// scan: los .md de la carpeta (sin subcarpetas), por id. Dos archivos con el mismo id: se usa el primero y se avisa.
func scan(dir string, rep *report) (map[string]localFile, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := map[string]localFile{}
	names := []string{}
	for _, e := range entries {
		n := e.Name()
		if e.IsDir() || strings.HasPrefix(n, ".") || !(strings.HasSuffix(strings.ToLower(n), ".md") || strings.HasSuffix(strings.ToLower(n), ".markdown")) {
			continue
		}
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		raw, err := os.ReadFile(filepath.Join(dir, n))
		if err != nil {
			rep.Skipped = append(rep.Skipped, n+" (no se pudo leer)")
			continue
		}
		body := lf(string(raw))
		if len(body) > maxBody {
			rep.Skipped = append(rep.Skipped, n+" (pasa de 256 KB)")
			continue
		}
		id := slug(n)
		if prev, dup := out[id]; dup {
			rep.Skipped = append(rep.Skipped, fmt.Sprintf("%s (mismo id «%s» que %s)", n, id, prev.name))
			continue
		}
		out[id] = localFile{name: n, body: body, sha: sum(body)}
	}
	return out, nil
}

func writeFile(dir, name, body string) error {
	p := filepath.Join(dir, name)
	tmp := p + ".gitdock-tmp"
	if err := os.WriteFile(tmp, []byte(body), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

// syncOnce hace una pasada completa. Deja el estado guardado aunque falle a la mitad (lo hecho, hecho está).
func syncOnce(a *api, dir string) (report, error) {
	var rep report
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return rep, err
	}
	st := loadState(dir)
	local, err := scan(dir, &rep)
	if err != nil {
		return rep, err
	}
	remoteList, err := a.list()
	if err != nil {
		return rep, err
	}
	remote := map[string]resourceSummary{}
	for _, r := range remoteList {
		remote[r.ID] = r
	}
	ids := map[string]bool{}
	for id := range local {
		ids[id] = true
	}
	for id := range remote {
		ids[id] = true
	}
	for id := range st.IDs {
		ids[id] = true
	}
	order := make([]string, 0, len(ids))
	for id := range ids {
		order = append(order, id)
	}
	sort.Strings(order)

	var firstErr error
	fail := func(err error) {
		if firstErr == nil {
			firstErr = err
		}
	}
	upload := func(id string, l localFile) bool {
		sha, err := a.put(id, title(l.name, l.body), l.body)
		if err != nil {
			fail(fmt.Errorf("subir %s: %w", l.name, err))
			return false
		}
		if sha == "" {
			sha = l.sha
		}
		st.IDs[id] = stateEntry{File: l.name, SHA: sha}
		rep.Uploaded = append(rep.Uploaded, l.name)
		return true
	}
	download := func(id, file string) (string, bool) {
		r, err := a.get(id)
		if err != nil {
			fail(fmt.Errorf("bajar %s: %w", id, err))
			return "", false
		}
		if file == "" {
			file = id + ".md"
		}
		if err := writeFile(dir, file, r.Body); err != nil {
			fail(fmt.Errorf("guardar %s: %w", file, err))
			return "", false
		}
		st.IDs[id] = stateEntry{File: file, SHA: sum(r.Body)}
		return file, true
	}

	for _, id := range order {
		if errors.Is(firstErr, errAuth) {
			break
		}
		l, hasL := local[id]
		r, hasR := remote[id]
		base, hasB := st.IDs[id]
		switch {
		case hasL && hasR && l.sha == r.SHA256:
			st.IDs[id] = stateEntry{File: l.name, SHA: l.sha}
			rep.Same++
		case hasL && hasR && hasB && l.sha == base.SHA: // solo cambió allá
			if f, ok := download(id, l.name); ok {
				rep.Downloaded = append(rep.Downloaded, f)
			}
		case hasL && hasR && hasB && r.SHA256 == base.SHA: // solo cambió aquí
			upload(id, l)
		case hasL && hasR: // cambiaron los dos (o primera vez con contenidos distintos): gana este equipo, se guarda la otra
			rr, err := a.get(id)
			if err != nil {
				fail(fmt.Errorf("bajar %s: %w", id, err))
				continue
			}
			cdir := filepath.Join(dir, ".gitdock", "conflictos")
			_ = os.MkdirAll(cdir, 0o700)
			copyName := fmt.Sprintf("%s-remoto-%s.md", id, time.Now().Format("20060102-150405"))
			if err := os.WriteFile(filepath.Join(cdir, copyName), []byte(rr.Body), 0o600); err != nil {
				fail(fmt.Errorf("guardar la copia del conflicto de %s: %w", id, err))
				continue
			}
			if upload(id, l) {
				rep.Conflicts = append(rep.Conflicts, fmt.Sprintf("%s (la versión de Hashcod quedó en .gitdock/conflictos/%s)", l.name, copyName))
			}
		case hasL && !hasR && hasB && l.sha == base.SHA: // borrado allá, aquí sin cambios
			if err := os.Remove(filepath.Join(dir, l.name)); err != nil {
				fail(fmt.Errorf("borrar %s: %w", l.name, err))
				continue
			}
			delete(st.IDs, id)
			rep.DeletedHere = append(rep.DeletedHere, l.name)
		case hasL && !hasR: // nuevo aquí (o cambiado aquí después de borrarse allá): se sube
			upload(id, l)
		case !hasL && hasR && hasB && r.SHA256 == base.SHA: // borrado aquí, allá sin cambios
			if err := a.del(id); err != nil {
				fail(fmt.Errorf("borrar %s en Hashcod: %w", id, err))
				continue
			}
			delete(st.IDs, id)
			rep.DeletedThere = append(rep.DeletedThere, base.File)
		case !hasL && hasR: // nuevo allá (o cambiado allá después de borrarse aquí): se baja
			name := ""
			if hasB {
				name = base.File
			}
			if f, ok := download(id, name); ok {
				rep.Downloaded = append(rep.Downloaded, f)
			}
		default: // ya no está en ningún lado
			delete(st.IDs, id)
		}
	}
	if err := saveState(dir, st); err != nil && firstErr == nil {
		firstErr = fmt.Errorf("guardar el estado: %w", err)
	}
	return rep, firstErr
}
