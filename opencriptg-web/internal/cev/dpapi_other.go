//go:build !windows

package cev

import "errors"

// DPAPI solo existe en Windows; en otros sistemas la custodia se hace con el kit de recuperación.
func DPAPIAvailable() bool { return false }

var errNoDPAPI = errors.New("DPAPI solo está disponible en Windows")

func ProtectKey(km, entropy []byte) ([]byte, error)       { return nil, errNoDPAPI }
func UnprotectKey(sealed, entropy []byte) ([]byte, error) { return nil, errNoDPAPI }
