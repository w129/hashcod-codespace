//go:build !linux

package main

// Output monitoring and the slide count bound apply where RLIMIT_FSIZE is unavailable.
func limitPresentationFileSize() (func(), error) { return func() {}, nil }
