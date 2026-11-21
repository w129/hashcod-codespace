package cev

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"math"
	"strings"
	"testing"
)

func TestHKDFRFC5869Case1(t *testing.T) {
	ikm, _ := hex.DecodeString(strings.Repeat("0b", 22))
	salt, _ := hex.DecodeString("000102030405060708090a0b0c")
	info, _ := hex.DecodeString("f0f1f2f3f4f5f6f7f8f9")
	_, okm := HKDF(ikm, salt, info, 42)
	if hex.EncodeToString(okm) != "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865" {
		t.Fatal("HKDF ≠ RFC 5869")
	}
}

func newVault(t *testing.T) (*Store, []byte, []byte) {
	code := make([]byte, 32)
	rand.Read(code)
	s, km, err := NewStore(code, Master{CodeID: "aes256"})
	if err != nil {
		t.Fatal(err)
	}
	return s, km, code
}

func TestSetRevealRotateRetire(t *testing.T) {
	s, km, code := newVault(t)
	r1, err := s.Set(km, "hashcod", "production", "DATABASE_PASSWORD", []byte("hunter2"))
	if err != nil || r1.Version != 1 {
		t.Fatal(err)
	}
	if strings.Contains(r1.CT, hex.EncodeToString([]byte("hunter2"))) {
		t.Fatal("texto plano visible en el registro")
	}
	r2, _ := s.Set(km, "hashcod", "production", "DATABASE_PASSWORD", []byte("n3w-secret"))
	if r2.Version != 2 || r2.RotatedFrom != r1.ID || r2.Salt == r1.Salt || r2.Nonce == r1.Nonce || r2.KeyFP == r1.KeyFP {
		t.Fatalf("rotación incorrecta: %+v", r2)
	}
	if old, _ := s.Find(r1.ID); old.Status != "retired" {
		t.Fatal("la versión anterior no quedó retirada")
	}
	km2, err := s.Unlock(code)
	if err != nil || !bytes.Equal(km, km2) {
		t.Fatal("desbloqueo con el código correcto")
	}
	if pt, err := s.Reveal(km2, r2.ID); err != nil || string(pt) != "n3w-secret" {
		t.Fatal("revelar")
	}
	if pt, _ := s.Reveal(km2, r1.ID); string(pt) != "hunter2" {
		t.Fatal("versión retirada sigue siendo descifrable para auditoría")
	}
	if err := s.Retire(r2.ID); err != nil {
		t.Fatal(err)
	}
	if ok, _ := s.AuditOK(); !ok || len(s.Audit) != 6 {
		t.Fatalf("auditoría: %d entradas", len(s.Audit))
	}
}

func TestIntegrity(t *testing.T) {
	s, km, _ := newVault(t)
	r, _ := s.Set(km, "p", "dev", "API_TOKEN", []byte("abcdefghijklmnop"))
	for bit := 0; bit < 128; bit += 37 {
		if _, err := Open(km, r, bit); err == nil || !strings.HasPrefix(err.Error(), "⊥") {
			t.Fatalf("bit %d alterado no detectado", bit)
		}
	}
	bad := r
	bad.Env = "production" // metadatos movidos a otro entorno
	if _, err := Open(km, bad, -1); err == nil {
		t.Fatal("AAD alterado no detectado")
	}
	bad = r
	tag, _ := hex.DecodeString(r.Tag)
	tag[0] ^= 1
	bad.Tag = hex.EncodeToString(tag)
	if _, err := Open(km, bad, -1); err == nil {
		t.Fatal("etiqueta alterada no detectada")
	}
	other := make([]byte, 32)
	rand.Read(other)
	if _, err := s.Unlock(other); err == nil {
		t.Fatal("aceptó un código maestro distinto")
	}
	s.Audit[1].Name = "OTRA"
	if ok, at := s.AuditOK(); ok || at != 1 {
		t.Fatal("edición de auditoría no detectada")
	}
}

func TestValidationAndKeySeparation(t *testing.T) {
	s, km, _ := newVault(t)
	for _, c := range [][3]string{{"P", "dev", "X"}, {"p", "dev", "lower"}, {"p", "d ev", "X"}, {"p", "dev", "1BAD"}} {
		if _, err := s.Set(km, c[0], c[1], c[2], []byte("v")); err == nil {
			t.Fatalf("aceptó %v", c)
		}
	}
	if _, err := s.Set(km, "p", "dev", "BIG", make([]byte, MaxValue+1)); err == nil {
		t.Fatal("aceptó valor enorme")
	}
	if _, _, err := NewStore([]byte("corto"), Master{}); err == nil {
		t.Fatal("aceptó código maestro de 5 bytes")
	}
	seen := map[string]bool{}
	for _, n := range []string{"A", "B", "C"} {
		r, _ := s.Set(km, "p", "dev", n, []byte("v"))
		ki, ka, _ := Keys(km, r)
		for _, k := range [][]byte{ki, ka} {
			if seen[hex.EncodeToString(k)] {
				t.Fatal("clave repetida: no hay separación")
			}
			seen[hex.EncodeToString(k)] = true
		}
	}
}

func TestAnalysisBytes(t *testing.T) {
	s, km, _ := newVault(t)
	r, _ := s.Set(km, "p", "dev", "K", []byte("valor"))
	_, ka, _ := Keys(km, r)
	b32, _ := AnalysisBytes(ka, r, 32)
	b100, _ := AnalysisBytes(ka, r, 100)
	if len(b100) != 100 || !bytes.Equal(b32, b100[:32]) {
		t.Fatal("el primer bloque debe ser HMAC(K_A, A‖N‖C‖T)")
	}
	nonce, _ := hex.DecodeString(r.Nonce)
	ct, _ := hex.DecodeString(r.CT)
	tag, _ := hex.DecodeString(r.Tag)
	if !bytes.Equal(b32, hmacSHA256(ka, []byte(r.AAD), nonce, ct, tag)) {
		t.Fatal("B ≠ definición")
	}
}

func TestGeometryIdentities(t *testing.T) {
	for _, n := range []byte{0, 1, 77, 128, 200, 255} {
		for _, q := range [][3]float64{{1, 1, 1}, {0.3, -2, 5}, {4, 0.5, -1}} {
			g := GeometryAt(n, q[0], q[1], q[2], [3]float64{0.01, -0.02, 0.005})
			if math.Abs(g.DetJ-128) > 1e-12 || math.Abs(g.DetG-16384) > 1e-6*16384 {
				t.Fatalf("det: %v %v", g.DetJ, g.DetG)
			}
			e := Eta(n)
			want := M3{{4 + e*e*q[1]*q[1], e * e * q[0] * q[1], 16 * e * q[1]}, {e * e * q[0] * q[1], 16 + e*e*q[0]*q[0], 16 * e * q[0]}, {16 * e * q[1], 16 * e * q[0], 256}}
			for i := 0; i < 3; i++ {
				for j := 0; j < 3; j++ {
					if math.Abs(g.G[i][j]-want[i][j]) > 1e-9 {
						t.Fatal("g ≠ fórmula desarrollada")
					}
				}
			}
			if prod := g.Eig[0] * g.Eig[1] * g.Eig[2]; math.Abs(prod-16384)/16384 > 1e-9 || g.Eig[0] <= 0 {
				t.Fatalf("autovalores: %v", g.Eig)
			}
			if math.Abs(g.Ds2-g.JdqSq) > 1e-12 {
				t.Fatal("ds² ≠ |J dq|²")
			}
			for k, w := range LaplaceExpected {
				if math.Abs(g.Laplace[k]-w) > 1e-5 {
					t.Fatalf("Δ_g %s = %v (esperado %v)", k, g.Laplace[k], w)
				}
			}
			nu := math.Hypot(g.U[0], g.U[2])
			if math.Abs(nu-1) > 1e-15 {
				t.Fatal("û no unitario")
			}
		}
	}
	if g := GeometryAt(0, 1, 1, 1, [3]float64{}); math.Abs(g.Kappa-8) > 1e-9 { // η=0: J=diag(2,4,16) → κ = 16/2
		t.Fatalf("κ con η=0: %v", g.Kappa)
	}
}

func TestSpectrumAndStats(t *testing.T) {
	b := make([]byte, 256)
	rand.Read(b)
	sp := DFTPower(b)
	if math.Abs(sp.SumP-256) > 1e-8 {
		t.Fatalf("Parseval: Σ P_k = %v (esperado N)", sp.SumP)
	}
	c := bytes.Repeat([]byte{64}, 64) // z_j constante → toda la energía en k = 0
	if sp := DFTPower(c); math.Abs(sp.P0-64) > 1e-9 || sp.MaxP > 1e-9 {
		t.Fatal("constante: energía fuera de DC")
	}
	if st := Statistics(c, 8); st.H != 0 || st.R[0] != 0 {
		t.Fatal("constante: H = 0")
	}
	alt := bytes.Repeat([]byte{0, 255}, 128)
	st := Statistics(alt, 4)
	if math.Abs(st.H-1) > 1e-12 || st.Rho[0] > -0.99 || st.Rho[1] < 0.99 {
		t.Fatalf("alternante: H=%v ρ=%v", st.H, st.Rho)
	}
}

func TestRecoveryKit(t *testing.T) {
	s, km, _ := newVault(t)
	if _, err := SealRecovery(km, s.Master.FP, "corta"); err == nil {
		t.Fatal("aceptó una frase de paso corta")
	}
	k, err := SealRecovery(km, s.Master.FP, "caballo bateria grapa correcta")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(k.Box, hex.EncodeToString(km)) {
		t.Fatal("K_M visible en el kit")
	}
	got, err := OpenRecovery(k, "caballo bateria grapa correcta")
	if err != nil || !bytes.Equal(got, km) || s.UnlockKey(got) != nil {
		t.Fatal("no recupera K_M")
	}
	if _, err := OpenRecovery(k, "caballo bateria grapa incorrecta"); err == nil {
		t.Fatal("aceptó una frase incorrecta")
	}
	bad := k
	bad.FP = "0000000000000000" // AAD distinto: kit de otra bóveda
	if _, err := OpenRecovery(bad, "caballo bateria grapa correcta"); err == nil {
		t.Fatal("aceptó un kit con la huella cambiada")
	}
	bad = k
	bad.M = 1 << 30
	if _, err := OpenRecovery(bad, "caballo bateria grapa correcta"); err == nil {
		t.Fatal("aceptó parámetros Argon2 abusivos")
	}
	if s.UnlockKey(make([]byte, 32)) == nil {
		t.Fatal("UnlockKey aceptó una clave ajena")
	}
	if DPAPIAvailable() {
		sealed, err := ProtectKey(km, DPAPIEntropy(s))
		if err != nil {
			t.Fatal(err)
		}
		back, err := UnprotectKey(sealed, DPAPIEntropy(s))
		if err != nil || !bytes.Equal(back, km) {
			t.Fatal("DPAPI ida y vuelta")
		}
	} else if _, err := ProtectKey(km, nil); err == nil {
		t.Fatal("DPAPI simulado fuera de Windows")
	}
}
