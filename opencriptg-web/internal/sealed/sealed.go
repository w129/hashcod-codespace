// Package sealed guarda blobs JSON cifrados con AES-256-GCM (NIST SP 800-38D).
// Formato: "OCGS1" ‖ nonce(12) ‖ ciphertext‖tag. El AAD liga el blob a su nombre lógico
// («history», «notes», «session:…»), de modo que un archivo no se puede hacer pasar por otro.
package sealed

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

const magic = "OCGS1"

func aead(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("clave de datos no válida")
	}
	b, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

func Seal(key []byte, name string, plain []byte) ([]byte, error) {
	g, err := aead(key)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, g.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	out := append([]byte(magic), nonce...)
	return g.Seal(out, nonce, plain, []byte(magic+"|"+name)), nil
}

func Open(key []byte, name string, blob []byte) ([]byte, error) {
	g, err := aead(key)
	if err != nil {
		return nil, err
	}
	if len(blob) < len(magic)+g.NonceSize()+g.Overhead() || string(blob[:len(magic)]) != magic {
		return nil, errors.New("archivo cifrado no válido")
	}
	n := blob[len(magic) : len(magic)+g.NonceSize()]
	p, err := g.Open(nil, n, blob[len(magic)+g.NonceSize():], []byte(magic+"|"+name))
	if err != nil {
		return nil, errors.New("no se pudo descifrar: el archivo es de otro code de acceso o fue alterado")
	}
	return p, nil
}

// Load descifra path en v; si no existe, deja v intacto y devuelve false.
func Load(key []byte, name, path string, v any) (bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	p, err := Open(key, name, b)
	if err != nil {
		return false, err
	}
	return true, json.Unmarshal(p, v)
}

// Save cifra v y lo escribe de forma atómica.
func Save(key []byte, name, path string, v any) error {
	p, err := json.Marshal(v)
	if err != nil {
		return err
	}
	b, err := Seal(key, name, p)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
