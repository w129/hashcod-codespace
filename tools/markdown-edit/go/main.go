package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
	"unicode/utf8"
)

const maxMarkdown = 1 << 20
const maxUpload = 8 << 20
const maxRequest = 12 << 20
const maxHTML = 5 << 20

type request struct {
	Action   string `json:"action"`
	Content  string `json:"content,omitempty"`
	Filename string `json:"filename,omitempty"`
	Data     string `json:"data,omitempty"`
}
type issue struct {
	Line    int    `json:"line"`
	Rule    string `json:"rule"`
	Message string `json:"message"`
}
type response struct {
	OK       bool    `json:"ok"`
	Error    string  `json:"error,omitempty"`
	Code     string  `json:"code,omitempty"`
	Issues   []issue `json:"issues,omitempty"`
	Markdown *string `json:"markdown,omitempty"`
	HTML     string  `json:"html,omitempty"`
	Engine   string  `json:"engine,omitempty"`
}
type toolError struct{ code, message string }

func (e *toolError) Error() string    { return e.message }
func fail(code, message string) error { return &toolError{code, message} }
func main() {
	result, err := handle(os.Stdin)
	if err != nil {
		result = response{Error: "No se pudo procesar el documento.", Code: "PROCESSING"}
		var expected *toolError
		if errors.As(err, &expected) {
			result.Error = expected.message
			result.Code = expected.code
		}
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(result)
}
func handle(reader io.Reader) (response, error) {
	body, err := io.ReadAll(io.LimitReader(reader, maxRequest+1))
	if err != nil || len(body) > maxRequest {
		return response{}, fail("SIZE", "La solicitud supera el tamaño permitido.")
	}
	if !utf8.Valid(body) {
		return response{}, fail("INVALID", "La solicitud debe usar UTF-8 válido.")
	}
	var value request
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&value) != nil || decoder.Decode(new(any)) != io.EOF {
		return response{}, fail("INVALID", "La solicitud no es válida.")
	}
	if value.Action != "convert" && (len(value.Content) > maxMarkdown || !utf8.ValidString(value.Content) || strings.ContainsRune(value.Content, 0)) {
		return response{}, fail("SIZE", "El documento admite hasta 1 MiB de texto UTF-8.")
	}
	if value.Action != "lint" && value.Action != "lint-fix" && value.Action != "convert" && value.Action != "present" {
		return response{}, fail("INVALID", "La herramienta no es válida.")
	}
	directory, err := os.MkdirTemp("", "hashcod-markdown-")
	if err != nil {
		return response{}, fail("STORAGE", "No se pudo preparar el documento.")
	}
	defer os.RemoveAll(directory)
	switch value.Action {
	case "lint":
		return lint(value.Content, false, directory)
	case "lint-fix":
		return lint(value.Content, true, directory)
	case "convert":
		return convert(value, directory)
	default:
		return present(value.Content, directory)
	}
}
func toolsRoot() string {
	if root := os.Getenv("MARKDOWN_TOOLS_ROOT"); root != "" {
		return root
	}
	executable, _ := os.Executable()
	return filepath.Dir(filepath.Dir(executable))
}
func binary(variable, fallback string) string {
	if value := os.Getenv(variable); value != "" {
		return value
	}
	return fallback
}
func childEnv(directory, executable string) []string {
	paths := []string{filepath.Dir(executable), filepath.Join(toolsRoot(), "runtime", "ruby", "bin")}
	if runtime.GOOS == "windows" {
		paths = append(paths, filepath.Join(os.Getenv("SystemRoot"), "System32"))
	} else {
		paths = append(paths, "/usr/local/bin", "/usr/bin", "/bin")
	}
	out := []string{"PATH=" + strings.Join(paths, string(os.PathListSeparator)), "HOME=" + directory, "TMP=" + directory, "TEMP=" + directory, "TMPDIR=" + directory, "XDG_CONFIG_HOME=" + directory, "XDG_CACHE_HOME=" + directory, "LANG=C.UTF-8", "RUBYOPT=-EUTF-8:UTF-8", "PYTHONNOUSERSITE=1", "PYTHONDONTWRITEBYTECODE=1"}
	for _, key := range []string{"SystemRoot", "WINDIR", "GEM_HOME", "GEM_PATH"} {
		if value := os.Getenv(key); value != "" {
			out = append(out, key+"="+value)
		}
	}
	return out
}

type limitedBuffer struct {
	bytes.Buffer
	limit int
}

func (b *limitedBuffer) Write(value []byte) (int, error) {
	if len(value) > b.limit-b.Len() {
		return 0, fail("SIZE", "El resultado supera el tamaño permitido.")
	}
	return b.Buffer.Write(value)
}
func run(executable string, args []string, input []byte, directory string, outputLimit int, watchedFile string) ([]byte, int, error) {
	resolved, err := exec.LookPath(executable)
	if err != nil {
		return nil, 0, fail("UNAVAILABLE", "Esta herramienta no está instalada en este entorno.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, resolved, args...)
	command.Dir = directory
	command.Env = childEnv(directory, resolved)
	command.Stdin = bytes.NewReader(input)
	command.WaitDelay = 2 * time.Second
	stdout, stderr := &limitedBuffer{limit: outputLimit}, &limitedBuffer{limit: 8192}
	command.Stdout = stdout
	command.Stderr = stderr
	if err = command.Start(); err != nil {
		return nil, 0, fail("UNAVAILABLE", "No se pudo iniciar esta herramienta.")
	}
	done := make(chan error, 1)
	go func() { done <- command.Wait() }()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case err = <-done:
			if watchedFile != "" {
				if stat, e := os.Stat(watchedFile); e == nil && stat.Size() >= maxHTML {
					return nil, 0, fail("SIZE", "La presentación supera el tamaño permitido.")
				}
			}
			if ctx.Err() != nil {
				return nil, 0, fail("TIMEOUT", "El procesamiento tardó demasiado. Prueba un documento más pequeño.")
			}
			if err != nil {
				var exit *exec.ExitError
				if errors.As(err, &exit) {
					return stdout.Bytes(), exit.ExitCode(), nil
				}
				return nil, 0, fail("PROCESSING", "No se pudo completar el procesamiento.")
			}
			return stdout.Bytes(), 0, nil
		case <-ticker.C:
			if watchedFile != "" {
				if stat, e := os.Stat(watchedFile); e == nil && stat.Size() > maxHTML {
					cancel()
					_ = command.Process.Kill()
					<-done
					return nil, 0, fail("SIZE", "La presentación supera el tamaño permitido.")
				}
			}
		}
	}
}
func lint(content string, fix bool, directory string) (response, error) {
	file, config := filepath.Join(directory, "document.md"), filepath.Join(directory, "trusted.mdlrc")
	if os.WriteFile(file, []byte(content), 0600) != nil || os.WriteFile(config, []byte("# trusted configuration\n"), 0600) != nil {
		return response{}, fail("STORAGE", "No se pudo preparar el documento.")
	}
	args := []string{"--config", config, "--json"}
	if fix {
		args = append(args, "--fix")
	}
	args = append(args, file)
	executable := binary("MARKDOWN_MDL_BIN", "mdl")
	if script := os.Getenv("MARKDOWN_MDL_SCRIPT"); script != "" {
		executable = binary("MARKDOWN_RUBY_BIN", "ruby")
		args = append([]string{script}, args...)
	}
	output, status, err := run(executable, args, nil, directory, 4<<20, "")
	if err != nil {
		return response{}, err
	}
	if status != 0 && status != 1 {
		return response{}, fail("PROCESSING", "No se pudo revisar el documento.")
	}
	var native []struct {
		Line        int    `json:"line"`
		Rule        string `json:"rule"`
		Description string `json:"description"`
		Corrected   bool   `json:"corrected"`
	}
	if json.Unmarshal(output, &native) != nil {
		return response{}, fail("PROCESSING", "La revisión no devolvió un resultado válido.")
	}
	result := response{OK: true, Issues: []issue{}, Engine: "markdownlint (Ruby)"}
	for _, entry := range native {
		if fix && entry.Corrected {
			continue
		}
		if entry.Line < 1 || !regexp.MustCompile(`^MD\d{3}$`).MatchString(entry.Rule) {
			return response{}, fail("PROCESSING", "La revisión no es válida.")
		}
		if len(result.Issues) < 2000 {
			result.Issues = append(result.Issues, issue{entry.Line, entry.Rule, entry.Description})
		}
	}
	if fix {
		data, e := os.ReadFile(file)
		if e != nil || len(data) > maxMarkdown || !utf8.Valid(data) {
			return response{}, fail("SIZE", "La corrección supera el tamaño permitido.")
		}
		value := string(data)
		result.Markdown = &value
	}
	return result, nil
}
func convert(value request, directory string) (response, error) {
	extension := strings.ToLower(filepath.Ext(value.Filename))
	allowed := map[string]bool{".pdf": true, ".docx": true, ".pptx": true, ".xlsx": true, ".html": true, ".htm": true, ".csv": true, ".txt": true}
	if !allowed[extension] {
		return response{}, fail("FORMAT", "Elige PDF, DOCX, PPTX, XLSX, HTML, CSV o TXT.")
	}
	data, err := base64.StdEncoding.Strict().DecodeString(value.Data)
	if err != nil || len(data) == 0 || len(data) > maxUpload {
		return response{}, fail("SIZE", "El archivo admite hasta 8 MiB.")
	}
	payload, _ := json.Marshal(map[string]string{"extension": extension, "data": value.Data})
	executable := os.Getenv("MARKDOWN_CONVERTER_BIN")
	args := []string{}
	if executable == "" {
		executable = binary("MARKDOWN_PYTHON_BIN", "python3")
		args = []string{filepath.Join(toolsRoot(), "python", "convert.py")}
	}
	output, status, err := run(executable, args, payload, directory, 8<<20, "")
	if err != nil {
		return response{}, err
	}
	if status != 0 {
		return response{}, fail("PROCESSING", "No se pudo convertir el documento.")
	}
	var result response
	if json.Unmarshal(output, &result) != nil {
		return response{}, fail("PROCESSING", "La conversión no devolvió un resultado válido.")
	}
	if !result.OK {
		return response{}, fail(result.Code, result.Error)
	}
	if result.Markdown == nil || len(*result.Markdown) > maxMarkdown || !utf8.ValidString(*result.Markdown) || strings.ContainsRune(*result.Markdown, 0) {
		return response{}, fail("SIZE", "El Markdown convertido supera el tamaño permitido.")
	}
	result.Engine = "Microsoft MarkItDown"
	return result, nil
}

var simpleLanguage = regexp.MustCompile(`^[A-Za-z0-9_#.-]{0,40}$`)

func validatePresentation(content string) error {
	trimmed := strings.TrimSpace(strings.TrimPrefix(content, "\ufeff"))
	first := strings.TrimSpace(strings.SplitN(trimmed, "\n", 2)[0])
	if first == "---" {
		return fail("UNSAFE_CONTENT", "No se admiten metadatos YAML ni instrucciones externas.")
	}
	if trimmed == "" {
		return fail("INVALID", "Escribe el contenido de la presentación.")
	}
	for _, c := range content {
		if (c < 32 && c != '\n' && c != '\r' && c != '\t') || (c >= 127 && c <= 159) {
			return fail("UNSAFE_CONTENT", "El documento contiene caracteres de control.")
		}
	}
	source := []byte(content)
	document := goldmark.DefaultParser().Parse(text.NewReader(source))
	slides := 1
	err := ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch current := node.(type) {
		case *ast.Image:
			return ast.WalkStop, fail("UNSAFE_CONTENT", "Las presentaciones no admiten imágenes ni archivos externos.")
		case *ast.HTMLBlock:
			var raw bytes.Buffer
			for i := 0; i < current.Lines().Len(); i++ {
				segment := current.Lines().At(i)
				raw.Write(segment.Value(source))
			}
			if current.HasClosure() {
				raw.Write(current.ClosureLine.Value(source))
			}
			if strings.TrimSpace(raw.String()) != "<!-- end_slide -->" {
				return ast.WalkStop, fail("UNSAFE_CONTENT", "No se admite HTML ni instrucciones externas.")
			}
			slides++
		case *ast.RawHTML:
			return ast.WalkStop, fail("UNSAFE_CONTENT", "No se admite HTML ni instrucciones externas.")
		case *ast.ThematicBreak:
			slides++
		case *ast.FencedCodeBlock:
			if current.Info != nil && !simpleLanguage.Match(current.Info.Text(source)) {
				return ast.WalkStop, fail("UNSAFE_CONTENT", "Los bloques solo admiten el nombre del lenguaje, sin ejecución ni renderizadores.")
			}
		}
		if slides > 200 {
			return ast.WalkStop, fail("SIZE", "La presentación admite hasta 200 diapositivas.")
		}
		return ast.WalkContinue, nil
	})
	return err
}
func present(content, directory string) (response, error) {
	if err := validatePresentation(content); err != nil {
		return response{}, err
	}
	file, output := filepath.Join(directory, "slides.md"), filepath.Join(directory, "slides.html")
	if os.WriteFile(file, []byte(content), 0600) != nil {
		return response{}, fail("STORAGE", "No se pudo preparar la presentación.")
	}
	restoreLimit, err := limitPresentationFileSize()
	if err != nil {
		return response{}, fail("STORAGE", "No se pudo limitar la presentación.")
	}
	defer restoreLimit()
	args := []string{"--export-html", "--theme", "light", "--config-file", filepath.Join(toolsRoot(), "rust", "presenterm.yaml"), "--output", output, file}
	_, status, err := run(binary("MARKDOWN_PRESENTERM_BIN", "presenterm"), args, nil, directory, 8192, output)
	if err != nil {
		return response{}, err
	}
	if status != 0 {
		return response{}, fail("PROCESSING", "No se pudo generar la presentación. Comprueba el Markdown.")
	}
	info, err := os.Stat(output)
	if err != nil || info.Size() > maxHTML {
		return response{}, fail("SIZE", "La presentación supera el tamaño permitido.")
	}
	data, err := os.ReadFile(output)
	if err != nil || !utf8.Valid(data) {
		return response{}, fail("PROCESSING", "La presentación no es válida.")
	}
	return response{OK: true, HTML: string(data), Engine: "presenterm (Rust)"}, nil
}
