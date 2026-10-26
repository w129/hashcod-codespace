//go:build linux

package main

import "syscall"

func limitPresentationFileSize() (func(), error) {
	var original syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_FSIZE, &original); err != nil {
		return nil, err
	}
	limited := original
	if limited.Cur > 5<<20 {
		limited.Cur = 5 << 20
	}
	if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &limited); err != nil {
		return nil, err
	}
	// Restore before serializing JSON to PHP's regular output file.
	return func() { _ = syscall.Setrlimit(syscall.RLIMIT_FSIZE, &original) }, nil
}
