//go:build windows

package cev

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
)

// DPAPIAvailable indica si este sistema puede sellar claves con DPAPI.
func DPAPIAvailable() bool { return true }

func blob(b []byte) *windows.DataBlob {
	if len(b) == 0 {
		return &windows.DataBlob{}
	}
	return &windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}

func takeBlob(out *windows.DataBlob) []byte {
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	res := make([]byte, out.Size)
	copy(res, unsafe.Slice(out.Data, out.Size))
	return res
}

// ProtectKey sella km para el usuario de Windows actual (CRYPTPROTECT_UI_FORBIDDEN).
func ProtectKey(km, entropy []byte) ([]byte, error) {
	var out windows.DataBlob
	desc, _ := windows.UTF16PtrFromString("OpencriptG CEV master key")
	if err := windows.CryptProtectData(blob(km), desc, blob(entropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, errors.New("DPAPI no pudo sellar la clave: " + err.Error())
	}
	return takeBlob(&out), nil
}

// UnprotectKey abre un sello DPAPI creado por el mismo usuario de Windows.
func UnprotectKey(sealed, entropy []byte) ([]byte, error) {
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(blob(sealed), nil, blob(entropy), 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, errors.New("DPAPI no pudo abrir la clave (¿otro usuario o equipo?): " + err.Error())
	}
	return takeBlob(&out), nil
}
