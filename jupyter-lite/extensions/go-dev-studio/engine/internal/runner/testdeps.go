package runner

import (
	"errors"
	"io"
	"reflect"
	"regexp"
	"testing"
	"time"
)

// corpusEntry mirrors the testing package's alias (an unnamed struct), so Deps satisfies its testDeps interface.
type corpusEntry = struct {
	Parent     string
	Path       string
	Data       []byte
	Values     []any
	Generation int
	IsSeed     bool
}

// Deps is the minimal test driver testing.MainStart needs: pattern matching, no profiling, no fuzzing, no coverage (the
// interpreter cannot instrument code; the Test Lab says so instead of showing a number).
type Deps struct{ Path string }

func (d Deps) ImportPath() string                      { return d.Path }
func (Deps) MatchString(pat, str string) (bool, error) { return regexp.MatchString(pat, str) }
func (Deps) SetPanicOnExit0(bool)                      {}
func (Deps) StartCPUProfile(io.Writer) error {
	return errors.New("perfiles no disponibles en el navegador")
}
func (Deps) StopCPUProfile()        {}
func (Deps) StartTestLog(io.Writer) {}
func (Deps) StopTestLog() error     { return nil }
func (Deps) WriteProfileTo(string, io.Writer, int) error {
	return errors.New("perfiles no disponibles en el navegador")
}
func (Deps) RunFuzzWorker(func(corpusEntry) error) error              { return errors.New("fuzzing no disponible") }
func (Deps) ReadCorpus(string, []reflect.Type) ([]corpusEntry, error) { return nil, nil }
func (Deps) CheckCorpus([]any, []reflect.Type) error                  { return nil }
func (Deps) ResetCoverage()                                           {}
func (Deps) SnapshotCoverage()                                        {}
func (Deps) CoordinateFuzzing(time.Duration, int64, time.Duration, int64, int, []corpusEntry, []reflect.Type, string, string) error {
	return errors.New("fuzzing no disponible")
}
func (Deps) InitRuntimeCoverage() (string, func(string, string) (string, error), func() float64) {
	return "", nil, nil
}

// RunTests runs tests and benchmarks through testing.MainStart, which returns an exit code instead of exiting.
// Flags (-test.v, -test.run, -test.bench…) must be set on flag.CommandLine first.
func RunTests(importPath string, tests []testing.InternalTest, benches []testing.InternalBenchmark) int {
	m := testing.MainStart(Deps{Path: importPath}, tests, benches, nil, nil)
	return m.Run()
}
