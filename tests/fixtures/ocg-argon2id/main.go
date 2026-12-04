// Argon2id con los parámetros del bloqueo de entrada de OpencriptG (opencriptg-web/cmd/desktop/lock.go: t=3, 64 MiB, 4 hilos, 32 bytes),
// para que una prueba construya el servidor con un archivo de acceso inicial de prueba (-ldflags -X main.bootSaltHex/bootHashHex),
// igual que lock_test.go. Solo pruebas. Uso (desde opencriptg-web/): go run ../tests/fixtures/ocg-argon2id/main.go <texto> <sal-hex>
package main

import (
	"encoding/hex"
	"fmt"
	"os"

	"golang.org/x/crypto/argon2"
)

func main() {
	salt, err := hex.DecodeString(os.Args[2])
	if err != nil || len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "uso: main.go <texto> <sal-hex>")
		os.Exit(2)
	}
	fmt.Print(hex.EncodeToString(argon2.IDKey([]byte(os.Args[1]), salt, 3, 64*1024, 4, 32)))
}
