//go:build windows

package convert

import (
	"os/exec"
	"syscall"
)

// hideWindow evita que se abra una consola por cada motor externo.
func hideWindow(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
}
