//go:build windows

package main

// Windows: el token se protege con DPAPI (CryptProtectData, ligado a tu usuario de Windows), la consola acepta colores y el token
// se escribe sin que se vea en pantalla.

import (
	"bufio"
	"errors"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"unsafe"
)

var (
	crypt32            = syscall.NewLazyDLL("crypt32.dll")
	kernel32           = syscall.NewLazyDLL("kernel32.dll")
	procProtect        = crypt32.NewProc("CryptProtectData")
	procUnprotect      = crypt32.NewProc("CryptUnprotectData")
	procLocalFree      = kernel32.NewProc("LocalFree")
	procGetConsoleMode = kernel32.NewProc("GetConsoleMode")
	procSetConsoleMode = kernel32.NewProc("SetConsoleMode")
	dpapiEntropy       = []byte("hashcod-gitdock-token-v1")
)

type dataBlob struct {
	size uint32
	data *byte
}

func blobOf(b []byte) *dataBlob {
	if len(b) == 0 {
		return &dataBlob{}
	}
	return &dataBlob{size: uint32(len(b)), data: &b[0]}
}

func (b *dataBlob) bytes() []byte {
	out := make([]byte, b.size)
	copy(out, unsafe.Slice(b.data, b.size))
	return out
}

const cryptprotectUIForbidden = 0x1

func protect(plain []byte) ([]byte, string, error) {
	var out dataBlob
	r, _, err := procProtect.Call(uintptr(unsafe.Pointer(blobOf(plain))), 0, uintptr(unsafe.Pointer(blobOf(dpapiEntropy))), 0, 0, cryptprotectUIForbidden, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, "", errors.New("DPAPI no pudo proteger el token: " + err.Error())
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.data)))
	return out.bytes(), "dpapi", nil
}

func unprotect(blob []byte) ([]byte, error) {
	var out dataBlob
	r, _, err := procUnprotect.Call(uintptr(unsafe.Pointer(blobOf(blob))), 0, uintptr(unsafe.Pointer(blobOf(dpapiEntropy))), 0, 0, cryptprotectUIForbidden, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, errors.New("DPAPI: " + err.Error())
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.data)))
	return out.bytes(), nil
}

func consoleMode(f *os.File) (uint32, bool) {
	var m uint32
	r, _, _ := procGetConsoleMode.Call(f.Fd(), uintptr(unsafe.Pointer(&m)))
	return m, r != 0
}

func enableColors() bool {
	m, ok := consoleMode(os.Stdout)
	if !ok {
		return false
	}
	r, _, _ := procSetConsoleMode.Call(os.Stdout.Fd(), uintptr(m|0x0004)) // ENABLE_VIRTUAL_TERMINAL_PROCESSING
	return r != 0
}

func readHidden(in *bufio.Reader) (string, error) {
	m, ok := consoleMode(os.Stdin)
	if ok {
		procSetConsoleMode.Call(os.Stdin.Fd(), uintptr(m&^0x0004)) // sin ENABLE_ECHO_INPUT
		defer func() { procSetConsoleMode.Call(os.Stdin.Fd(), uintptr(m)); os.Stdout.WriteString("\n") }()
	}
	s, err := in.ReadString('\n')
	return strings.TrimSpace(s), err
}

// doubleClicked: abierto desde el Explorador (la consola es solo de este proceso): al terminar se espera una tecla.
func doubleClicked() bool {
	proc := kernel32.NewProc("GetConsoleProcessList")
	ids := make([]uint32, 4)
	n, _, _ := proc.Call(uintptr(unsafe.Pointer(&ids[0])), 4)
	return n == 1
}

func openFolder(dir string) { _ = exec.Command("explorer.exe", dir).Start() }
