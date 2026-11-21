package cev

// Custodia de la clave maestra K_M (corrige la limitación «el archivo maestro es la única llave»):
//
//   - DPAPI (Windows): K_M se sella con CryptProtectData para el usuario de Windows actual. La
//     bóveda se abre sin el archivo del código maestro y no se puede abrir copiando store.json a
//     otro usuario o equipo. En otros sistemas se informa de que no está disponible.
//   - Kit de recuperación: K_M cifrada con AES-256-GCM bajo una clave Argon2id(frase de paso)
//     (RFC 9106, t = 3, m = 64 MiB, p = 4). Permite recuperar la bóveda si se pierde el maestro.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// UnlockKey comprueba que una K_M (de DPAPI, del kit o de la caché) corresponde a la bóveda.
func (s *Store) UnlockKey(km []byte) error {
	if len(km) != 32 || !hmac.Equal([]byte(KeyFP(km)), []byte(s.Master.FP)) {
		return errors.New("la clave no corresponde a esta bóveda (huella distinta)")
	}
	return nil
}

// DPAPIEntropy liga el sello DPAPI a esta bóveda concreta (entropía adicional de CryptProtectData).
func DPAPIEntropy(s *Store) []byte {
	h := sha256.Sum256([]byte("OpencriptG/CEV/1|dpapi|" + s.Master.Salt + "|" + s.Master.FP))
	return h[:]
}

type RecoveryKit struct {
	Protocol string `json:"protocol"`
	FP       string `json:"fp"`
	KDF      string `json:"kdf"`
	T        uint32 `json:"t"`
	M        uint32 `json:"m"`
	P        uint8  `json:"p"`
	Salt     string `json:"salt"`
	Nonce    string `json:"nonce"`
	Box      string `json:"box"`
	Created  string `json:"created"`
}

const MinPassphrase = 12

func passKey(pass string, salt []byte, t, m uint32, p uint8) []byte {
	return argon2.IDKey([]byte(pass), salt, t, m, p, 32)
}

func checkPass(pass string) error {
	if utf8.RuneCountInString(pass) < MinPassphrase {
		return errors.New("la frase de paso debe tener al menos 12 caracteres (mejor 4 o más palabras)")
	}
	return nil
}

// SealRecovery cifra K_M con una frase de paso. El AAD liga el kit a la huella de la bóveda.
func SealRecovery(km []byte, fp, pass string) (RecoveryKit, error) {
	if err := checkPass(pass); err != nil {
		return RecoveryKit{}, err
	}
	k := RecoveryKit{Protocol: "CEV-RECOVERY/1", FP: fp, KDF: "argon2id", T: 3, M: 64 * 1024, P: 4, Created: now()}
	salt, nonce := rnd(16), rnd(12)
	key := passKey(pass, salt, k.T, k.M, k.P)
	b, _ := aes.NewCipher(key)
	g, _ := cipher.NewGCM(b)
	k.Salt, k.Nonce = hex.EncodeToString(salt), hex.EncodeToString(nonce)
	k.Box = hex.EncodeToString(g.Seal(nil, nonce, km, []byte("CEV/1|recovery|"+fp)))
	return k, nil
}

// OpenRecovery devuelve K_M si la frase de paso es correcta.
func OpenRecovery(k RecoveryKit, pass string) ([]byte, error) {
	if k.Protocol != "CEV-RECOVERY/1" || k.KDF != "argon2id" {
		return nil, errors.New("kit de recuperación no reconocido")
	}
	if k.M > 1<<20 || k.T > 16 || k.P == 0 || k.P > 16 { // límites contra kits manipulados (DoS de memoria)
		return nil, errors.New("parámetros Argon2id fuera de rango")
	}
	salt, e1 := hex.DecodeString(k.Salt)
	nonce, e2 := hex.DecodeString(k.Nonce)
	box, e3 := hex.DecodeString(k.Box)
	if e1 != nil || e2 != nil || e3 != nil || len(nonce) != 12 {
		return nil, errors.New("kit de recuperación dañado")
	}
	b, _ := aes.NewCipher(passKey(pass, salt, k.T, k.M, k.P))
	g, _ := cipher.NewGCM(b)
	km, err := g.Open(nil, nonce, box, []byte("CEV/1|recovery|"+k.FP))
	if err != nil {
		return nil, errors.New("frase de paso incorrecta o kit alterado")
	}
	return km, nil
}
