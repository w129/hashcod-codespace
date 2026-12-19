package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
)

// Cada cuenta cifra lo suyo con su propia clave (AES-256-GCM). La clave no vive aquí: la deriva PHP de la clave de datos de
// la plataforma y nos la pasa en cada petición (puerta /api/notes-gate). Sin una petición de la cuenta, este motor no puede
// leer sus notas ni los códigos que dejó Hashcod Send en la bandeja.
type sealer struct{ aead cipher.AEAD }

func newSealer(key []byte) (*sealer, error) {
	if len(key) != 32 {
		return nil, errors.New("clave de cuenta inválida")
	}
	blk, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	a, err := cipher.NewGCM(blk)
	if err != nil {
		return nil, err
	}
	return &sealer{aead: a}, nil
}

// seal: nonce(12) || cifrado || etiqueta(16). aad ata el objeto a su nombre: no se puede mover un objeto a otra clave.
func (s *sealer) seal(plain []byte, aad string) []byte {
	nonce := make([]byte, s.aead.NonceSize())
	_, _ = rand.Read(nonce)
	return s.aead.Seal(nonce, nonce, plain, []byte(aad))
}

func (s *sealer) open(blob []byte, aad string) ([]byte, error) {
	ns := s.aead.NonceSize()
	if len(blob) < ns+s.aead.Overhead() {
		return nil, errors.New("objeto cifrado cortado")
	}
	return s.aead.Open(nil, blob[:ns], blob[ns:], []byte(aad))
}

// openOutbox abre un evento que dejó PHP (notes-lib.php: base64(nonce || cifrado || etiqueta), aad fija + cuenta).
func (s *sealer) openOutbox(acct, b64 string) ([]byte, error) {
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return nil, err
	}
	return s.open(raw, "hashcod-notes-outbox|v1|"+acct)
}
