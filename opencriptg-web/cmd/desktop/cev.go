package main

// API de CEV — Cryptographic Environment Variable. La bóveda vive en <workspace>/cev/store.json y solo
// contiene texto cifrado, sales, nonces, etiquetas y metadatos. Los valores en claro solo salen con la
// acción «reveal» (registrada en la auditoría). Las claves derivadas solo salen en «verify», para que
// Rust (WebAssembly) y Web Crypto comprueben de forma independiente cada registro en esta ventana.

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	desktop "opencriptg.local/desktop"
	"opencriptg.local/desktop/internal/cev"
	"opencriptg.local/desktop/internal/eoc"
)

const (
	cevStorePath = "cev/store.json"
	cevDPAPIPath = "cev/master.dpapi"
)

var (
	cevMu sync.Mutex
	// Sesión: K_M desbloqueada se conserva en memoria del proceso local hasta «Bloquear» o cerrar la app.
	cevSession struct {
		km  []byte
		fp  string
		how string
	}
	rustOnce sync.Once
	rustEng  *cev.RustEngine
	rustErr  error
)

// cevRustEngine carga el motor Rust (RustCrypto) en el proceso con wazero, una sola vez.
func cevRustEngine() (*cev.RustEngine, error) {
	rustOnce.Do(func() {
		b, err := desktop.WebAssets.ReadFile("web/cev/cev_rust.wasm")
		if err != nil {
			rustErr = err
			return
		}
		rustEng, rustErr = cev.NewRustEngine(b)
	})
	return rustEng, rustErr
}

func wipe(b []byte) {
	for i := range b {
		b[i] = 0
	}
}

type cevReq struct {
	Action      string          `json:"action"`
	MasterValue string          `json:"masterValue"`
	CodeID      string          `json:"codeId"`
	Variant     string          `json:"variant"`
	Label       string          `json:"label"`
	File        string          `json:"file"`
	Project     string          `json:"project"`
	Env         string          `json:"env"`
	Name        string          `json:"name"`
	Value       string          `json:"value"`
	Version     int             `json:"version"`
	ID          string          `json:"id"`
	Bit         int             `json:"bit"`
	N           int             `json:"n"`
	Q           [3]float64      `json:"q"`
	DQ          [3]float64      `json:"dq"`
	J           int             `json:"j"`
	MaxLag      int             `json:"maxLag"`
	Tool        string          `json:"tool"`
	Report      json.RawMessage `json:"report"`
	Passphrase  string          `json:"passphrase"`
	Confirm     string          `json:"confirm"`
}

var reCoffeeValue = regexp.MustCompile(`(?m)^\s{2}value:\s*(".*")\s*$`)

func coffeeValue(text string) (string, error) {
	m := reCoffeeValue.FindStringSubmatch(text)
	if m == nil {
		return "", errors.New("el archivo no contiene un valor de código")
	}
	var v string
	if err := json.Unmarshal([]byte(strings.ReplaceAll(m[1], `\#{`, `#{`)), &v); err != nil {
		return "", errors.New("valor de código ilegible")
	}
	return v, nil
}

func (a *api) cevLoad() (*cev.Store, error) {
	p, err := a.core.SafePath(cevStorePath)
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(p)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var s cev.Store
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, errors.New("cev/store.json dañado: " + err.Error())
	}
	return &s, nil
}

func (a *api) cevSave(s *cev.Store) error {
	p, err := a.core.SafePath(cevStorePath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(s, "", "  ")
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, p) // escritura atómica
}

// masterKeyFromFile deriva K_M del valor de un archivo .coffee (nil si no existe o no coincide).
func (a *api) masterKeyFromFile(s *cev.Store, rel string) ([]byte, string) {
	if rel == "" {
		return nil, "sin archivo"
	}
	text, err := a.core.ReadFile(rel)
	if err != nil {
		return nil, "no existe"
	}
	val, err := coffeeValue(text)
	if err != nil {
		return nil, "sin valor"
	}
	code, _, _ := eoc.Decode(val)
	km, err := s.Unlock(code)
	if err != nil {
		return nil, "modificado: ya no reproduce la huella de K_M"
	}
	return km, "ok"
}

func (a *api) readDPAPI(s *cev.Store) ([]byte, error) {
	p, err := a.core.SafePath(cevDPAPIPath)
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var f struct {
		FP   string `json:"fp"`
		Blob []byte `json:"blob"`
	}
	if json.Unmarshal(b, &f) != nil || f.FP != s.Master.FP {
		return nil, errors.New("sello DPAPI de otra bóveda")
	}
	return cev.UnprotectKey(f.Blob, cev.DPAPIEntropy(s))
}

// cevUnlock obtiene K_M por orden: código enviado → sesión → DPAPI → copia inmutable → archivo de origen.
func (a *api) cevUnlock(s *cev.Store, q cevReq) ([]byte, string, error) {
	if q.MasterValue != "" { // un código explícito siempre se comprueba, aunque haya sesión abierta
		code, _, _ := eoc.Decode(q.MasterValue)
		km, err := s.Unlock(code)
		if err != nil {
			return nil, "", err
		}
		return km, "código maestro elegido", nil
	}
	if cevSession.km != nil && cevSession.fp == s.Master.FP {
		return cevSession.km, cevSession.how, nil
	}
	if cev.DPAPIAvailable() {
		if km, err := a.readDPAPI(s); err == nil && s.UnlockKey(km) == nil {
			return km, "DPAPI de Windows", nil
		}
	}
	for _, f := range []struct{ rel, how string }{{s.Master.File, "copia inmutable del maestro"}, {s.Master.Source, "archivo de origen del maestro"}} {
		if km, st := a.masterKeyFromFile(s, f.rel); st == "ok" {
			return km, f.how, nil
		}
	}
	return nil, "", errors.New("bóveda bloqueada: elige el código maestro (por ejemplo la copia de tu carpeta de cr in) o usa tu kit de recuperación")
}

func (a *api) makeReadOnly(rel string) {
	if p, err := a.core.SafePath(rel); err == nil {
		_ = os.Chmod(p, 0400)
	}
}

// writeMasterCopy guarda una copia propia del código maestro en codes/cev/master/ y la deja en solo lectura.
func (a *api) writeMasterCopy(m cev.Master, value string) (string, error) {
	rel := fmt.Sprintf("codes/cev/master/%s_%s.coffee", safeID.ReplaceAllString(m.CodeID, "_"), time.Now().Format("20060102_150405"))
	text := strings.Join([]string{"# OpencriptG · CEV — copia inmutable del código maestro (" + m.Variant + " " + m.Label + ")",
		"# K_M = HKDF-SHA256(este código, sal de la bóveda, \"CEV/1|master\"). Archivo de solo lectura: ninguna herramienta lo sobrescribe.",
		"# Guarda también tu kit de recuperación. Si quitas este archivo del disco, la bóveda se abre con DPAPI (Windows) o con el kit.", "",
		"module.exports =", "  id: " + coffeeStr(m.CodeID), "  variant: " + coffeeStr(m.Variant), "  name: " + coffeeStr(m.Label), "  purpose: \"cev-master\"", "  value: " + coffeeStr(value), ""}, "\n")
	if _, err := a.core.SaveCode(rel, text, true); err != nil {
		return "", err
	}
	a.makeReadOnly(rel)
	return rel, nil
}

// ensureCustody: copia inmutable si falta (y conocemos el valor) y sello DPAPI si está disponible.
func (a *api) ensureCustody(s *cev.Store, km []byte, value string) (bool, error) {
	changed := false
	inCopy := strings.HasPrefix(s.Master.File, "codes/cev/master/")
	if _, st := a.masterKeyFromFile(s, s.Master.File); value != "" && (!inCopy || st != "ok") && !s.Master.Removed {
		rel, err := a.writeMasterCopy(s.Master, value)
		if err != nil {
			return false, err
		}
		if !inCopy && s.Master.File != "" {
			s.Master.Source = s.Master.File
		}
		s.Master.File = rel
		s.Log("master-copy")
		changed = true
	}
	if cev.DPAPIAvailable() {
		if _, err := a.readDPAPI(s); err != nil {
			sealed, err := cev.ProtectKey(km, cev.DPAPIEntropy(s))
			if err == nil {
				p, _ := a.core.SafePath(cevDPAPIPath)
				b, _ := json.Marshal(map[string]any{"fp": s.Master.FP, "blob": sealed})
				if os.WriteFile(p, b, 0600) == nil {
					s.Log("dpapi-seal")
					changed = true
				}
			}
		}
	}
	return changed, nil
}

func (a *api) cevCustody(s *cev.Store) map[string]any {
	files := []map[string]any{}
	for _, f := range []struct{ rel, role string }{{s.Master.File, "copia inmutable"}, {s.Master.Source, "origen"}} {
		if f.rel == "" {
			continue
		}
		_, st := a.masterKeyFromFile(s, f.rel)
		if s.Master.Removed && st == "no existe" {
			continue // quitado a propósito: la bóveda se abre con DPAPI o con el kit
		}
		ro := false
		if p, err := a.core.SafePath(f.rel); err == nil {
			if info, err := os.Stat(p); err == nil {
				ro = info.Mode().Perm()&0200 == 0
			}
		}
		files = append(files, map[string]any{"role": f.role, "path": f.rel, "state": st, "ok": st == "ok", "readOnly": ro})
	}
	_, dErr := a.readDPAPI(s)
	recs := []map[string]any{}
	for _, r := range s.Recovery {
		_, err := a.core.ReadFile(r.File)
		recs = append(recs, map[string]any{"file": r.File, "created": r.Created, "exists": err == nil})
	}
	return map[string]any{"files": files, "dpapiAvailable": cev.DPAPIAvailable(), "dpapiSealed": dErr == nil, "recovery": recs, "removed": s.Master.Removed}
}

func recordMeta(r cev.Record) map[string]any {
	return map[string]any{"id": r.ID, "name": r.Name, "project": r.Project, "env": r.Env, "version": r.Version, "status": r.Status,
		"created": r.Created, "rotatedFrom": r.RotatedFrom, "size": r.Size, "keyFp": r.KeyFP, "nonce": r.Nonce, "tag": r.Tag, "ctLen": len(r.CT) / 2, "aad": r.AAD}
}

func (a *api) cevStatus(s *cev.Store, km []byte, lockErr error) map[string]any {
	if s == nil {
		return map[string]any{"exists": false}
	}
	recs := []map[string]any{}
	for _, r := range s.Records {
		recs = append(recs, recordMeta(r))
	}
	ok, at := s.AuditOK()
	audit := []cev.Audit{}
	for i := len(s.Audit) - 1; i >= 0 && len(audit) < 40; i-- {
		audit = append(audit, s.Audit[i])
	}
	st := map[string]any{"exists": true, "custody": a.cevCustody(s), "unlockedBy": cevSession.how, "master": s.Master, "created": s.Created, "records": recs, "audit": audit, "auditOK": ok, "auditAt": at, "auditCount": len(s.Audit), "locked": km == nil, "storePath": cevStorePath}
	if lockErr != nil {
		st["lockError"] = lockErr.Error()
	}
	return st
}

func (a *api) registerCEV(mux *http.ServeMux) {
	mux.HandleFunc("/api/cev", a.tokenGuard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			http.Error(w, "method", 405)
			return
		}
		var q cevReq
		if er := decode(w, r, &q); er != nil {
			return
		}
		cevMu.Lock()
		defer cevMu.Unlock()
		res, err := a.cevAction(q)
		if err != nil {
			jsonOut(w, 400, map[string]string{"error": err.Error()})
			return
		}
		jsonOut(w, 200, res)
	}))
}

func (a *api) cevAction(q cevReq) (map[string]any, error) {
	s, err := a.cevLoad()
	if err != nil {
		return nil, err
	}
	py := eoc.DetectPython(filepath.Join(a.core.Root, ".ocg-runtime"))
	if q.Action == "init" {
		if s != nil && len(s.Records) > 0 {
			return nil, errors.New("ya existe una bóveda con variables; no se sobrescribe")
		}
		code, _, _ := eoc.Decode(q.MasterValue)
		ns, km, err := cev.NewStore(code, cev.Master{CodeID: q.CodeID, Variant: q.Variant, Label: q.Label, Source: q.File})
		if err != nil {
			return nil, err
		}
		// Siempre una copia propia e inmutable: regenerar el código en el catálogo no puede bloquear la bóveda.
		rel, err := a.writeMasterCopy(ns.Master, q.MasterValue)
		if err != nil {
			return nil, err
		}
		ns.Master.File = rel
		if _, err := a.ensureCustody(ns, km, ""); err != nil {
			return nil, err
		}
		if err := a.cevSave(ns); err != nil {
			return nil, err
		}
		cevSession.km, cevSession.fp, cevSession.how = km, ns.Master.FP, "código maestro elegido"
		return a.cevStatus(ns, km, nil), nil
	}
	if s == nil {
		if q.Action == "status" {
			return map[string]any{"exists": false, "python": py}, nil
		}
		return nil, errors.New("aún no hay bóveda: elige un código maestro para crearla")
	}
	if q.Action == "lock" {
		wipe(cevSession.km)
		cevSession.km, cevSession.fp, cevSession.how = nil, "", ""
		st := a.cevStatus(s, nil, errors.New("bloqueada por el usuario"))
		st["python"] = py
		return st, nil
	}
	if q.Action == "recovery-unlock" {
		return a.cevRecoveryUnlock(s, q, py)
	}
	km, how, lockErr := a.cevUnlock(s, q)
	if km != nil {
		cevSession.km, cevSession.fp, cevSession.how = km, s.Master.FP, how
		if changed, err := a.ensureCustody(s, km, q.MasterValue); err == nil && changed {
			_ = a.cevSave(s)
		}
	}
	if q.Action == "status" {
		st := a.cevStatus(s, km, lockErr)
		st["python"] = py
		return st, nil
	}
	if km == nil {
		return nil, lockErr
	}
	switch q.Action {
	case "set":
		rec, err := s.Set(km, q.Project, q.Env, q.Name, []byte(q.Value))
		if err != nil {
			return nil, err
		}
		if err := a.cevSave(s); err != nil {
			return nil, err
		}
		st := a.cevStatus(s, km, nil)
		st["record"] = recordMeta(rec)
		return st, nil
	case "reveal":
		pt, err := s.Reveal(km, q.ID)
		if err != nil {
			return nil, err
		}
		if err := a.cevSave(s); err != nil {
			return nil, err
		}
		return map[string]any{"value": string(pt)}, nil
	case "retire":
		if err := s.Retire(q.ID); err != nil {
			return nil, err
		}
		if err := a.cevSave(s); err != nil {
			return nil, err
		}
		return a.cevStatus(s, km, nil), nil
	case "tamper":
		rec, err := s.Find(q.ID)
		if err != nil {
			return nil, err
		}
		_, err = cev.Open(km, *rec, q.Bit)
		msg := "aceptado (¡esto no debería ocurrir!)"
		if err != nil {
			msg = err.Error()
		}
		return map[string]any{"result": msg, "rejected": err != nil, "bit": q.Bit, "ctBits": len(rec.CT) * 4}, nil
	case "keys":
		return a.cevKeys(s, km, q, py)
	case "analyze":
		return a.cevAnalyze(s, km, q, py)
	case "verify":
		return a.cevVerify(s, km, py)
	case "report":
		return a.cevReport(s, q)
	case "recovery-create":
		return a.cevRecoveryCreate(s, km, q)
	case "remove-master":
		return a.cevRemoveMaster(s, km, q)
	case "projectvars":
		return a.cevProjectVars(), nil
	case "migrate":
		return a.cevMigrate(s, km, q)
	}
	return nil, errors.New("acción no válida")
}

func (a *api) cevKeys(s *cev.Store, km []byte, q cevReq, py eoc.Python) (map[string]any, error) {
	rows := []map[string]any{}
	seen := map[string]int{}
	for _, r := range s.Records {
		ki, ka, err := cev.Keys(km, r)
		if err != nil {
			return nil, err
		}
		fi, fa := cev.KeyFP(ki), cev.KeyFP(ka)
		seen[fi]++
		seen[fa]++
		rows = append(rows, map[string]any{"id": r.ID, "name": r.Name, "project": r.Project, "env": r.Env, "version": r.Version, "status": r.Status, "salt": r.Salt,
			"infoCipher": cev.Info(r.Project, r.Env, r.Name, r.Version, "cipher"), "infoAnalysis": cev.Info(r.Project, r.Env, r.Name, r.Version, "analysis"), "fpCipher": fi, "fpAnalysis": fa, "storedFp": r.KeyFP, "fpMatch": fi == r.KeyFP})
	}
	dups := 0
	for _, c := range seen {
		if c > 1 {
			dups++
		}
	}
	res := map[string]any{"masterFp": s.Master.FP, "masterBytes": s.Master.Bytes, "masterSalt": s.Master.Salt, "keys": rows, "unique": dups == 0, "count": len(seen)}
	if q.Project != "" || q.Name != "" { // vista previa de la cadena info_i de una variable futura
		v := q.Version
		if v < 1 {
			v = 1
		}
		res["preview"] = map[string]string{"cipher": cev.Info(q.Project, q.Env, q.Name, v, "cipher"), "analysis": cev.Info(q.Project, q.Env, q.Name, v, "analysis")}
	}
	if len(s.Records) > 0 {
		r := s.Records[len(s.Records)-1]
		salt, _ := hex.DecodeString(r.Salt)
		res["python"] = cev.VerifyKeyFP(py, km, salt, cev.Info(r.Project, r.Env, r.Name, r.Version, "cipher"), r.KeyFP)
	} else {
		res["python"] = cev.PyCheck{Available: py.Available, Version: py.Version, Error: "sin variables que verificar"}
	}
	return res, nil
}

func analysisMsg(r cev.Record) []byte {
	n, _ := hex.DecodeString(r.Nonce)
	c, _ := hex.DecodeString(r.CT)
	t, _ := hex.DecodeString(r.Tag)
	return append(append(append([]byte(r.AAD), n...), c...), t...)
}

func (a *api) cevAnalyze(s *cev.Store, km []byte, q cevReq, py eoc.Python) (map[string]any, error) {
	rec, err := s.Find(q.ID)
	if err != nil {
		return nil, err
	}
	if q.N < 32 || q.N > 4096 {
		return nil, errors.New("tamaño de muestra: entre 32 y 4096 bytes")
	}
	for _, x := range append(q.Q[:], q.DQ[:]...) {
		if math.IsNaN(x) || math.IsInf(x, 0) || math.Abs(x) > 1e6 {
			return nil, errors.New("coordenadas fuera de rango (|x| ≤ 10⁶)")
		}
	}
	_, ka, err := cev.Keys(km, *rec)
	if err != nil {
		return nil, err
	}
	b, err := cev.AnalysisBytes(ka, *rec, q.N)
	if err != nil {
		return nil, err
	}
	j := q.J
	if j < 0 || j >= len(b) {
		j = 0
	}
	res := map[string]any{"b": hex.EncodeToString(b), "n": len(b), "j": j, "q": q.Q}
	var geo []float64
	var ks []int
	var pk, stf []float64
	switch q.Tool {
	case "basis":
		res["vectors"] = cev.BuildVectors(b, q.Q[0], q.Q[1])
		g := cev.GeometryAt(b[j], q.Q[0], q.Q[1], q.Q[2], q.DQ)
		res["geometry"], geo = g, g.Flat()
	case "geometry":
		g := cev.GeometryAt(b[j], q.Q[0], q.Q[1], q.Q[2], q.DQ)
		res["geometry"], res["summary"], geo = g, cev.SummarizeGeometry(b, q.Q[0], q.Q[1], q.Q[2]), g.Flat()
	case "spectrum":
		sp := cev.DFTPower(b)
		res["spectrum"] = sp
		for k := 0; k < len(b) && len(ks) < 64; k += 1 + len(b)/64 { // Python verifica 64 frecuencias repartidas
			ks = append(ks, k)
			pk = append(pk, sp.P[k])
		}
	case "statistics":
		lag := q.MaxLag
		if lag <= 0 || lag > 64 {
			lag = 32
		}
		st := cev.Statistics(b, lag)
		an := eoc.Analyze(b)
		res["stats"], res["nist"] = st, map[string]any{"monobitP": an.MonobitP, "runsP": an.RunsP, "runsApplicable": an.RunsApplicable, "onesRatio": an.OnesRatio, "serialCorr": an.SerialCorr}
		stf = append([]float64{st.H, st.HMax, st.Mean, st.Chi2}, st.R...)
		q.MaxLag = lag
	default:
		return nil, errors.New("herramienta de análisis no válida")
	}
	res["python"] = cev.VerifyAnalysis(py, ka, analysisMsg(*rec), q.N, b, j, q.Q, q.DQ, geo, ks, pk, q.MaxLag, stf)
	if ks != nil {
		res["pyKs"] = ks
	}
	return res, nil
}

func (a *api) cevVerify(s *cev.Store, km []byte, py eoc.Python) (map[string]any, error) {
	re, rerr := cevRustEngine()
	recs := []map[string]any{}
	nonces := map[string]int{}
	allOK := true
	for _, r := range s.Records {
		ki, ka, _ := cev.Keys(km, r)
		_, err := cev.Open(km, r, -1)
		nonces[r.Nonce]++
		b32, _ := cev.AnalysisBytes(ka, r, 32)
		rustOpen, rustB := false, false
		if rerr == nil { // segunda implementación independiente (RustCrypto vía wazero), sin sacar claves del proceso
			nonce, _ := hex.DecodeString(r.Nonce)
			ct, _ := hex.DecodeString(r.CT + r.Tag)
			rustOpen, _ = re.GCMOpen(ki, nonce, []byte(r.AAD), ct)
			rb, _ := re.AnalysisBytes(ka, analysisMsg(r), 32)
			rustB = hex.EncodeToString(rb) == hex.EncodeToString(b32)
		}
		wipe(ki)
		wipe(ka)
		ok := err == nil && cev.AAD(r) == r.AAD && rustOpen && rustB
		allOK = allOK && ok
		e := ""
		if err != nil {
			e = err.Error()
		}
		recs = append(recs, map[string]any{"id": r.ID, "name": r.Name, "project": r.Project, "env": r.Env, "version": r.Version, "status": r.Status,
			"goOpen": err == nil, "aadOK": cev.AAD(r) == r.AAD, "fpOK": r.KeyFP != "", "rustOpen": rustOpen, "rustB": rustB, "error": e})
	}
	dupN := 0
	for _, c := range nonces {
		if c > 1 {
			dupN++
		}
	}
	aok, at := s.AuditOK()
	res := map[string]any{"records": recs, "allOpen": allOK, "nonceReuse": dupN, "auditOK": aok, "auditAt": at, "auditCount": len(s.Audit), "masterFp": s.Master.FP, "masterBytes": s.Master.Bytes, "custody": a.cevCustody(s)}
	if rerr != nil {
		res["rustError"] = rerr.Error()
	}
	for _, r := range s.Records {
		if r.Status != "active" {
			continue
		}
		_, ka, _ := cev.Keys(km, r)
		b, _ := cev.AnalysisBytes(ka, r, 256)
		gs := cev.SummarizeGeometry(b, 1, 1, 1)
		sp := cev.DFTPower(b)
		st := cev.Statistics(b, 16)
		g := cev.GeometryAt(b[0], 1, 1, 1, [3]float64{0.01, 0.01, 0.01})
		res["math"] = map[string]any{"record": r.Name, "detJMaxErr": gs.DetJMaxErr, "laplaceMaxErr": gs.LaplaceMaxErr, "parsevalErr": math.Abs(sp.SumP - float64(len(b))), "h": st.H, "hMax": st.HMax, "b": hex.EncodeToString(b)}
		res["python"] = cev.VerifyAnalysis(py, ka, analysisMsg(r), 256, b, 0, [3]float64{1, 1, 1}, [3]float64{0.01, 0.01, 0.01}, g.Flat(), []int{0, 1, 17, 128, 255}, []float64{sp.P[0], sp.P[1], sp.P[17], sp.P[128], sp.P[255]}, 16, append([]float64{st.H, st.HMax, st.Mean, st.Chi2}, st.R...))
		wipe(ka)
		break
	}
	return res, nil
}

var reKit = regexp.MustCompile(`(?m)^\s{2}kit:\s*(\{.*\})\s*$`)

func (a *api) cevRecoveryCreate(s *cev.Store, km []byte, q cevReq) (map[string]any, error) {
	kit, err := cev.SealRecovery(km, s.Master.FP, q.Passphrase)
	if err != nil {
		return nil, err
	}
	kj, _ := json.Marshal(kit)
	rel := fmt.Sprintf("codes/cev/recovery/OpencriptG-CEV-recuperacion_%s_%s.coffee", s.Master.FP[:8], time.Now().Format("20060102_150405"))
	text := strings.Join([]string{"# OpencriptG · CEV — KIT DE RECUPERACIÓN de la bóveda " + s.Master.FP,
		"# Contiene K_M cifrada con AES-256-GCM bajo Argon2id(tu frase de paso). Sin la frase de paso no sirve de nada.",
		"# Guárdalo FUERA de este equipo (USB, nube cifrada) y no guardes la frase de paso junto a él.", "",
		"module.exports =", "  purpose: \"cev-recovery\"", "  vault: " + coffeeStr(s.Master.FP), "  kit: " + string(kj), ""}, "\n")
	ext, err := a.core.SaveCode(rel, text, true)
	if err != nil {
		return nil, err
	}
	s.Recovery = append(s.Recovery, cev.RecoveryRef{File: rel, Created: kit.Created})
	s.Log("recovery-create")
	if err := a.cevSave(s); err != nil {
		return nil, err
	}
	return map[string]any{"saved": map[string]string{"path": rel, "external": ext}, "custody": a.cevCustody(s)}, nil
}

func (a *api) cevRecoveryUnlock(s *cev.Store, q cevReq, py eoc.Python) (map[string]any, error) {
	text, err := a.core.ReadFile(q.File)
	if err != nil {
		return nil, errors.New("no se encuentra el kit de recuperación: " + q.File)
	}
	m := reKit.FindStringSubmatch(text)
	if m == nil {
		return nil, errors.New("el archivo no es un kit de recuperación de CEV")
	}
	var kit cev.RecoveryKit
	if err := json.Unmarshal([]byte(m[1]), &kit); err != nil {
		return nil, errors.New("kit de recuperación dañado")
	}
	km, err := cev.OpenRecovery(kit, q.Passphrase)
	if err != nil {
		return nil, err
	}
	if err := s.UnlockKey(km); err != nil {
		return nil, errors.New("este kit pertenece a otra bóveda")
	}
	cevSession.km, cevSession.fp, cevSession.how = km, s.Master.FP, "kit de recuperación"
	s.Log("recovery-unlock")
	_, _ = a.ensureCustody(s, km, "")
	if err := a.cevSave(s); err != nil {
		return nil, err
	}
	st := a.cevStatus(s, km, nil)
	st["python"] = py
	return st, nil
}

// cevRemoveMaster quita del disco las copias en claro del código maestro (solo si hay otra vía de apertura).
func (a *api) cevRemoveMaster(s *cev.Store, km []byte, q cevReq) (map[string]any, error) {
	if q.Confirm != "QUITAR" {
		return nil, errors.New("escribe QUITAR para confirmar")
	}
	_, dErr := a.readDPAPI(s)
	kitOK := false
	for _, r := range s.Recovery {
		if _, err := a.core.ReadFile(r.File); err == nil {
			kitOK = true
		}
	}
	if !kitOK {
		return nil, errors.New("primero crea un kit de recuperación: sin él, perder DPAPI o el equipo dejaría la bóveda inaccesible")
	}
	removed := []string{}
	for _, rel := range []string{s.Master.File, s.Master.Source} {
		if rel == "" {
			continue
		}
		if k, st := a.masterKeyFromFile(s, rel); st == "ok" && k != nil { // solo archivos que contienen ESTE maestro
			p, _ := a.core.SafePath(rel)
			_ = os.Chmod(p, 0600)
			if os.Remove(p) == nil {
				removed = append(removed, rel)
			}
		}
	}
	s.Master.Removed = true
	s.Log("master-removed")
	if err := a.cevSave(s); err != nil {
		return nil, err
	}
	how := "kit de recuperación"
	if dErr == nil {
		how = "DPAPI de Windows (y kit de recuperación)"
	}
	return map[string]any{"removed": removed, "opensWith": how, "custody": a.cevCustody(s), "note": "Las copias de tu carpeta de cr in no se tocan: guárdalas fuera del equipo o bórralas tú."}, nil
}

func (a *api) cevProjectVars() map[string]any {
	vars := a.core.ProjectVars()
	out := []map[string]any{}
	for k, v := range vars {
		out = append(out, map[string]any{"name": k, "length": len(v), "preview": maskValue(v)})
	}
	return map[string]any{"vars": out, "file": ".ocg-variables.json"}
}

func maskValue(v string) string {
	r := []rune(v)
	if len(r) <= 4 {
		return strings.Repeat("•", len(r))
	}
	return string(r[:2]) + strings.Repeat("•", len(r)-4) + string(r[len(r)-2:])
}

// cevMigrate mueve una variable de proyecto en claro a la bóveda cifrada y la borra del JSON en claro.
func (a *api) cevMigrate(s *cev.Store, km []byte, q cevReq) (map[string]any, error) {
	val, ok := a.core.ProjectVars()[q.Name]
	if !ok {
		return nil, errors.New("variable de proyecto inexistente")
	}
	name := strings.ToUpper(q.Name)
	rec, err := s.Set(km, q.Project, q.Env, name, []byte(val))
	if err != nil {
		return nil, err
	}
	if err := a.cevSave(s); err != nil {
		return nil, err
	}
	if err := a.core.DeleteVar(q.Name); err != nil {
		return nil, errors.New("cifrada en la bóveda, pero no se pudo borrar de .ocg-variables.json: " + err.Error())
	}
	s.Log("migrate")
	_ = a.cevSave(s)
	st := a.cevStatus(s, km, nil)
	st["record"] = recordMeta(rec)
	st["projectVars"] = a.cevProjectVars()
	return st, nil
}

func (a *api) cevReport(s *cev.Store, q cevReq) (map[string]any, error) {
	titles := map[string]string{"key": "CEV-Key", "cipher": "CEV-Cipher", "basis": "CEV-Basis", "geometry": "CEV-Geometry", "spectrum": "CEV-Spectrum", "statistics": "CEV-Statistics", "verify": "CEV-Verify"}
	t, ok := titles[q.Tool]
	if !ok {
		return nil, errors.New("herramienta no válida")
	}
	if len(q.Report) == 0 || !json.Valid(q.Report) || len(q.Report) > 96*1024 {
		return nil, errors.New("informe no válido")
	}
	if strings.Contains(string(q.Report), `"ki"`) || strings.Contains(string(q.Report), `"ka"`) {
		return nil, errors.New("el informe no puede contener claves derivadas")
	}
	ok2, _ := s.AuditOK()
	L := []string{"# OpencriptG · " + t + " — Cryptographic Environment Variable",
		"# Bóveda " + cevStorePath + " · código maestro " + s.Master.Variant + " " + s.Master.Label + " · huella K_M " + s.Master.FP,
		fmt.Sprintf("# %d variable(s) · auditoría encadenada: %v · generado %s", len(s.Records), ok2, time.Now().UTC().Format(time.RFC3339)),
		"# Este informe no contiene valores en claro ni claves.", "",
		"module.exports =", "  tool: " + coffeeStr(t), "  protocol: " + coffeeStr(cev.Protocol), "  masterFp: " + coffeeStr(s.Master.FP),
		"  report: " + strings.ReplaceAll(string(q.Report), "#{", `\#{`), ""}
	rel := fmt.Sprintf("codes/cev/%s/%s_%s.coffee", q.Tool, strings.ToLower(strings.ReplaceAll(t, "-", "_")), time.Now().Format("20060102_150405"))
	ext, err := a.core.SaveCode(rel, strings.Join(L, "\n"), true)
	if err != nil {
		return nil, err
	}
	return map[string]any{"saved": map[string]string{"path": rel, "external": ext}}, nil
}
