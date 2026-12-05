//go:build !windows

package main

// Fuera de Windows (pruebas, Linux, macOS): sin DPAPI, el token queda en el archivo de configuración con permisos 0600.

import (
	"bufio"
	"os"
	"os/exec"
	"strings"
)

func protect(plain []byte) ([]byte, string, error) {
	return append([]byte(nil), plain...), "archivo-0600", nil
}

func unprotect(blob []byte) ([]byte, error) { return append([]byte(nil), blob...), nil }

func enableColors() bool {
	fi, err := os.Stdout.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0 && os.Getenv("NO_COLOR") == ""
}

func readHidden(in *bufio.Reader) (string, error) {
	s, err := in.ReadString('\n')
	return strings.TrimSpace(s), err
}

func doubleClicked() bool { return false }

func openFolder(dir string) { _ = exec.Command("xdg-open", dir).Start() }
