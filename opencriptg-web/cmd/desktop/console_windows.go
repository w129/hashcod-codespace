//go:build windows

package main

import "golang.org/x/sys/windows"

// disableQuickEdit quita el «modo de selección» de la consola: un clic en la ventana congelaba la salida
// (título «Seleccionar …») y con ella el servidor y la apertura del navegador.
func disableQuickEdit() {
	h, err := windows.GetStdHandle(windows.STD_INPUT_HANDLE)
	if err != nil {
		return
	}
	var mode uint32
	if windows.GetConsoleMode(h, &mode) != nil {
		return
	}
	_ = windows.SetConsoleMode(h, (mode&^windows.ENABLE_QUICK_EDIT_MODE)|windows.ENABLE_EXTENDED_FLAGS)
}
