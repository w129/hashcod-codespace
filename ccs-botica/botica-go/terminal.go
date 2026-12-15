package main

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type TermChunk struct {
	Seq  int64  `json:"seq"`
	TS   string `json:"ts"`
	Kind string `json:"kind"` // stdout | stderr | stdin | system
	Text string `json:"text"`
}

type TerminalManager struct {
	mu         sync.Mutex
	scriptPath string
	workDir    string
	cmd        *exec.Cmd
	stdin      io.WriteCloser
	running    bool
	pid        int
	seq        int64
	chunks     []TermChunk
}

func NewTerminalManager(rootDir, exportsDir string) *TerminalManager {
	workDir := exportsDir
	if info, err := os.Stat(workDir); err != nil || !info.IsDir() {
		workDir = rootDir
	}
	return &TerminalManager{
		scriptPath: filepath.Join(rootDir, "#!prcom.py"),
		workDir:    workDir,
		chunks:     make([]TermChunk, 0, 256),
	}
}

func (tm *TerminalManager) appendLocked(kind, text string) {
	tm.seq++
	tm.chunks = append(tm.chunks, TermChunk{
		Seq:  tm.seq,
		TS:   time.Now().Format("15:04:05"),
		Kind: kind,
		Text: text,
	})
	if len(tm.chunks) > 1500 {
		tm.chunks = tm.chunks[len(tm.chunks)-1200:]
	}
}

func (tm *TerminalManager) Start() (map[string]any, error) {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	if tm.running && tm.cmd != nil && tm.cmd.Process != nil {
		return tm.statusLocked(), nil
	}
	if _, err := os.Stat(tm.scriptPath); err != nil {
		return nil, fmt.Errorf("no se encontró %s", tm.scriptPath)
	}

	baseParent := filepath.Dir(tm.workDir)
	cacheDir := filepath.Join(baseParent, ".gitlog_cache")
	tmpDir := filepath.Join(baseParent, ".toolchain", "tmp")
	_ = os.MkdirAll(cacheDir, 0o755)
	_ = os.MkdirAll(tmpDir, 0o755)

	pyBin := strings.TrimSpace(os.Getenv("CCS_PYTHON_BIN"))
	if pyBin == "" {
		for _, cand := range []string{"/opt/l8-py/bin/python", "python3", "python"} {
			if p, err := exec.LookPath(cand); err == nil {
				pyBin = p
				break
			}
		}
		if pyBin == "" {
			pyBin = "python3"
		}
	}
	cmd := exec.Command(pyBin, "-u", "-X", "utf8", tm.scriptPath)
	cmd.Dir = tm.workDir
	cmd.Env = append(os.Environ(),
		"PYTHONIOENCODING=utf-8",
		"PYTHONUNBUFFERED=1",
		"TERM=xterm-256color",
		"CCS_CACHE_ROOT="+cacheDir,
		"TMP="+tmpDir,
		"TEMP="+tmpDir,
		"GIT_TERMINAL_PROMPT=0",
	)

	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, err
	}

	if err := cmd.Start(); err != nil {
		return nil, err
	}

	tm.cmd = cmd
	tm.stdin = stdin
	tm.running = true
	tm.pid = cmd.Process.Pid
	tm.appendLocked("system", fmt.Sprintf("[Botica Terminal] #!prcom.py iniciado (PID %d) en %s\n", tm.pid, tm.workDir))

	go tm.pumpReader("stdout", stdout)
	go tm.pumpReader("stderr", stderr)
	go func(c *exec.Cmd, pid int) {
		err := c.Wait()
		tm.mu.Lock()
		defer tm.mu.Unlock()
		if tm.cmd == c {
			tm.running = false
			tm.pid = 0
			tm.stdin = nil
			tm.cmd = nil
			if err != nil {
				tm.appendLocked("system", fmt.Sprintf("\n[Botica Terminal] Proceso PID %d finalizado (%v).\n", pid, err))
			} else {
				tm.appendLocked("system", fmt.Sprintf("\n[Botica Terminal] Proceso PID %d finalizado limpiamente.\n", pid))
			}
		}
	}(cmd, tm.pid)

	return tm.statusLocked(), nil
}

func (tm *TerminalManager) pumpReader(kind string, r io.Reader) {
	reader := bufio.NewReader(r)
	buf := make([]byte, 4096)
	for {
		n, err := reader.Read(buf)
		if n > 0 {
			chunk := string(buf[:n])
			tm.mu.Lock()
			tm.appendLocked(kind, chunk)
			tm.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

func (tm *TerminalManager) SendInput(line string) error {
	tm.mu.Lock()
	if !tm.running || tm.stdin == nil {
		tm.mu.Unlock()
		if _, err := tm.Start(); err != nil {
			return err
		}
		time.Sleep(250 * time.Millisecond)
		tm.mu.Lock()
	}
	defer tm.mu.Unlock()
	if tm.stdin == nil {
		return fmt.Errorf("la terminal no está lista")
	}
	clean := strings.TrimRight(line, "\r\n")
	tm.appendLocked("stdin", clean+"\n")
	_, err := io.WriteString(tm.stdin, clean+"\n")
	return err
}

func (tm *TerminalManager) Stop() {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	if tm.stdin != nil {
		_ = tm.stdin.Close()
		tm.stdin = nil
	}
	if tm.cmd != nil && tm.cmd.Process != nil {
		_ = tm.cmd.Process.Kill()
	}
	tm.running = false
	tm.pid = 0
	tm.cmd = nil
}

func (tm *TerminalManager) Clear() {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	tm.chunks = tm.chunks[:0]
}

func (tm *TerminalManager) statusLocked() map[string]any {
	return map[string]any{
		"ok":       true,
		"running":  tm.running,
		"pid":      tm.pid,
		"work_dir": tm.workDir,
		"seq":      tm.seq,
	}
}

func (tm *TerminalManager) Status() map[string]any {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	return tm.statusLocked()
}

func (tm *TerminalManager) OutputSince(since int64) map[string]any {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	out := make([]TermChunk, 0)
	for _, ch := range tm.chunks {
		if ch.Seq > since {
			out = append(out, ch)
		}
	}
	return map[string]any{
		"ok":       true,
		"running":  tm.running,
		"pid":      tm.pid,
		"work_dir": tm.workDir,
		"seq":      tm.seq,
		"chunks":   out,
	}
}
