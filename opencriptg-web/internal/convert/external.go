package convert

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Motores externos opcionales. Se buscan como en Filee (docs/ENGINES.md): 1) la ruta que indique el usuario
// (variable OCG_ENGINE_<ID>), 2) la copia que Filee descargó en %LOCALAPPDATA%\Filee\engines, 3) el PATH y
// las carpetas donde los instaladores habituales los ponen. OpencriptG no descarga nada por su cuenta.

type external struct {
	id, name, formats, hint string
	bins                    []string // nombres del ejecutable (sin .exe)
	dirs                    []string // carpetas habituales (se aceptan comodines)
	fileeDir                string   // subcarpeta en %LOCALAPPDATA%\Filee\engines
	edges                   []Edge
	timeout                 time.Duration
	args                    func(from, to, in, out, tmp string, o Options) ([]string, []string, error) // argumentos y variables de entorno extra
	collect                 func(tmp, in, out, to string) error                                        // si el motor no escribe directamente en out
	mu                      sync.Mutex
	cache                   *EngineStatus
	cachedAt                time.Time
}

func (e *external) ID() string    { return e.id }
func (e *external) Name() string  { return e.name }
func (e *external) Edges() []Edge { return e.edges }

func exe(n string) string {
	if runtime.GOOS == "windows" {
		return n + ".exe"
	}
	return n
}

func (e *external) find() string {
	if p := strings.TrimSpace(os.Getenv("OCG_ENGINE_" + strings.ToUpper(e.id))); p != "" {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	if e.fileeDir != "" {
		if base := fileeEngines(); base != "" {
			if p := findIn(filepath.Join(base, e.fileeDir), e.bins, 4); p != "" {
				return p
			}
		}
	}
	for _, b := range e.bins {
		if runtime.GOOS == "windows" && b == "convert" { // convert.exe de Windows es otra herramienta del sistema
			continue
		}
		if p, err := exec.LookPath(exe(b)); err == nil {
			return p
		}
	}
	for _, d := range e.dirs {
		d = os.ExpandEnv(d)
		matches, _ := filepath.Glob(d)
		sort.Sort(sort.Reverse(sort.StringSlice(matches))) // la versión más alta primero
		for _, m := range matches {
			for _, b := range e.bins {
				p := filepath.Join(m, exe(b))
				if st, err := os.Stat(p); err == nil && !st.IsDir() {
					return p
				}
			}
		}
	}
	return ""
}

func fileeEngines() string {
	if runtime.GOOS == "windows" {
		if la := os.Getenv("LOCALAPPDATA"); la != "" {
			return filepath.Join(la, "Filee", "engines")
		}
		return ""
	}
	h, _ := os.UserHomeDir()
	if runtime.GOOS == "darwin" {
		return filepath.Join(h, "Library", "Application Support", "Filee", "engines")
	}
	return filepath.Join(h, ".local", "share", "Filee", "engines")
}

func findIn(dir string, bins []string, depth int) string {
	found := ""
	root := strings.Count(filepath.Clean(dir), string(os.PathSeparator))
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || found != "" {
			return filepath.SkipDir
		}
		if d.IsDir() && strings.Count(p, string(os.PathSeparator))-root > depth {
			return filepath.SkipDir
		}
		if !d.IsDir() {
			for _, b := range bins {
				if strings.EqualFold(d.Name(), exe(b)) {
					found = p
					return filepath.SkipAll
				}
			}
		}
		return nil
	})
	return found
}

func (e *external) Status() EngineStatus {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.cache != nil && time.Since(e.cachedAt) < 20*time.Second {
		return *e.cache
	}
	p := e.find()
	st := EngineStatus{ID: e.id, Name: e.name, Available: p != "", Path: p, Hint: e.hint, Formats: e.formats}
	e.cache, e.cachedAt = &st, time.Now()
	return st
}

// Refresh olvida la detección guardada (tras instalar un motor).
func (e *external) Refresh() { e.mu.Lock(); e.cache = nil; e.mu.Unlock() }

func (e *external) Run(ctx context.Context, from, to, in, out string, o Options) error {
	st := e.Status()
	if !st.Available {
		return fmt.Errorf("%s no está instalado", e.name)
	}
	tmp, err := os.MkdirTemp(filepath.Dir(out), "eng-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	args, env, err := e.args(from, to, in, out, tmp, o)
	if err != nil {
		return err
	}
	to2 := e.timeout
	if to2 == 0 {
		to2 = 10 * time.Minute
	}
	cctx, cancel := context.WithTimeout(ctx, to2)
	defer cancel()
	cmd := exec.CommandContext(cctx, st.Path, args...)
	cmd.Dir = tmp
	cmd.Env = append(os.Environ(), env...)
	hideWindow(cmd)
	outB, err := cmd.CombinedOutput()
	// Pandoc 3.1.x con --sandbox no encuentra sus propias plantillas DOCX/ODT/EPUB: se repite sin
	// sandbox, limitando la búsqueda de recursos a la carpeta temporal.
	if err != nil && e.id == "pandoc" && strings.Contains(string(outB), "Could not find data file") {
		var a2 []string
		for _, x := range args {
			if x != "--sandbox" {
				a2 = append(a2, x)
			}
		}
		a2 = append([]string{"--resource-path=" + tmp}, a2...)
		cmd = exec.CommandContext(cctx, st.Path, a2...)
		cmd.Dir = tmp
		cmd.Env = append(os.Environ(), env...)
		hideWindow(cmd)
		outB, err = cmd.CombinedOutput()
	}
	if cctx.Err() == context.DeadlineExceeded {
		return fmt.Errorf("%s tardó demasiado (más de %s)", e.name, to2)
	}
	if err != nil {
		msg := strings.TrimSpace(string(outB))
		if len(msg) > 400 {
			msg = "…" + msg[len(msg)-400:]
		}
		return fmt.Errorf("%s falló: %v %s", e.name, err, msg)
	}
	if e.collect != nil {
		if err := e.collect(tmp, in, out, to); err != nil {
			return err
		}
	}
	if st, err := os.Stat(out); err != nil || st.Size() == 0 {
		return fmt.Errorf("%s no produjo el archivo de salida", e.name)
	}
	return nil
}

// newestWith mueve a out el archivo más reciente de dir con la extensión ext.
func newestWith(dir, ext, out string) error {
	var best string
	var bt time.Time
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.EqualFold(filepath.Ext(p), "."+ext) {
			if fi, err := d.Info(); err == nil && fi.ModTime().After(bt) {
				best, bt = p, fi.ModTime()
			}
		}
		return nil
	})
	if best == "" {
		return errors.New("el motor no produjo el archivo de salida")
	}
	if err := os.Rename(best, out); err != nil {
		b, err2 := os.ReadFile(best)
		if err2 != nil {
			return err
		}
		return os.WriteFile(out, b, 0o600)
	}
	return nil
}

func q(o Options, def int) int { return quality(o, def) }

// Externals devuelve los motores externos opcionales.
func Externals() []*external {
	audio := []string{"mp3", "wav", "flac", "ogg", "opus", "m4a", "aac"}
	video := []string{"mp4", "mkv", "webm", "mov", "avi"}
	ffEdges := append(pairs(audio, audio, 20), pairs(video, video, 30)...)
	ffEdges = append(ffEdges, pairs(video, audio, 25)...)
	ffEdges = append(ffEdges, pairs(video, []string{"gif"}, 30)...)
	ffEdges = append(ffEdges, Edge{"gif", "mp4", 30}, Edge{"gif", "webm", 30})

	writer := []string{"docx", "doc", "odt", "rtf", "wps"}
	calc := []string{"xlsx", "xls", "ods"}
	impress := []string{"pptx", "ppt", "odp"}
	loEdges := append(pairs(writer, []string{"pdf"}, 20), pairs(writer, []string{"docx", "odt", "rtf"}, 25)...)
	loEdges = append(loEdges, pairs(append(calc, "csv"), []string{"pdf"}, 20)...)
	loEdges = append(loEdges, pairs(calc, []string{"xlsx", "ods", "xls"}, 25)...)
	loEdges = append(loEdges, pairs(impress, []string{"pdf"}, 20)...)
	loEdges = append(loEdges, pairs(impress, []string{"pptx", "odp"}, 25)...)
	loEdges = append(loEdges, Edge{"html", "pdf", 26}, Edge{"html", "docx", 28})

	pdIn := []string{"md", "html", "docx", "odt", "rst", "tex", "org", "epub"}
	pdOut := []string{"md", "html", "docx", "odt", "epub", "rst", "tex", "org", "adoc", "txt"}
	pdEdges := pairs(pdIn, pdOut, 15)

	gsEdges := []Edge{{"eps", "pdf", 15}, {"ps", "pdf", 15}, {"ai", "pdf", 18}, {"eps", "png", 18}, {"ps", "png", 18}, {"pdf", "png", 18}}

	imIn := []string{"heic", "avif", "psd", "tga", "jp2", "jxl", "svg", "webp", "png", "jpg", "tiff", "bmp", "gif"}
	imEdges := pairs(imIn, []string{"png", "jpg", "webp"}, 14)
	imEdges = append(imEdges, pairs([]string{"png", "jpg", "tiff", "bmp", "gif", "webp"}, []string{"avif", "jxl"}, 16)...)

	eb := []string{"epub", "mobi", "azw3", "fb2"}
	cbEdges := pairs(eb, []string{"epub", "mobi", "azw3", "pdf"}, 20)

	fileeIn := []string{"hwp", "hwpx", "heic", "avif", "jxl", "psd", "cdr", "ai", "emf", "wmf", "eps", "dwg", "dxf"}
	fileeEdges := pairs(fileeIn, []string{"pdf", "png", "jpg", "docx"}, 40)
	fileeEdges = append(fileeEdges, Edge{"hwp", "hwpx", 40}, Edge{"hwpx", "hwp", 40}, Edge{"docx", "hwpx", 40})

	ffArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		a := []string{"-hide_banner", "-nostdin", "-y", "-i", in}
		scale := ""
		if o.MaxSide > 0 {
			scale = fmt.Sprintf("scale='if(gt(iw,ih),min(%d,iw),-2)':'if(gt(iw,ih),-2,min(%d,ih))'", o.MaxSide, o.MaxSide)
		}
		qq := q(o, 75)
		crf := strconv.Itoa(35 - qq*17/100) // calidad 100 → 18, 50 → 27
		switch to {
		case "mp3":
			a = append(a, "-vn", "-c:a", "libmp3lame", "-q:a", strconv.Itoa(max(0, min(9, (100-qq)/11))))
		case "wav":
			a = append(a, "-vn", "-c:a", "pcm_s16le")
		case "flac":
			a = append(a, "-vn", "-c:a", "flac")
		case "ogg":
			a = append(a, "-vn", "-c:a", "libvorbis", "-q:a", strconv.Itoa(max(0, min(10, qq/10))))
		case "opus":
			a = append(a, "-vn", "-c:a", "libopus", "-b:a", strconv.Itoa(64+qq)+"k")
		case "m4a", "aac":
			a = append(a, "-vn", "-c:a", "aac", "-b:a", strconv.Itoa(96+qq)+"k")
		case "mp4", "mov", "mkv":
			if scale != "" {
				a = append(a, "-vf", scale)
			}
			a = append(a, "-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k")
			if to == "mp4" || to == "mov" {
				a = append(a, "-movflags", "+faststart")
			}
		case "webm":
			if scale != "" {
				a = append(a, "-vf", scale)
			}
			a = append(a, "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", strconv.Itoa(45-qq*15/100), "-c:a", "libopus")
		case "avi":
			if scale != "" {
				a = append(a, "-vf", scale)
			}
			a = append(a, "-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame")
		case "gif":
			side := 640
			if o.MaxSide > 0 {
				side = o.MaxSide
			}
			a = append(a, "-vf", fmt.Sprintf("fps=12,scale='min(%d,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse", side), "-loop", "0")
		default:
			return nil, nil, fmt.Errorf("FFmpeg: formato no admitido %s", to)
		}
		return append(a, out), nil, nil
	}
	loFilter := map[string]string{"pdf": "pdf", "docx": "docx:MS Word 2007 XML", "odt": "odt", "rtf": "rtf", "xlsx": "xlsx:Calc MS Excel 2007 XML", "ods": "ods", "xls": "xls:MS Excel 97", "pptx": "pptx:Impress MS PowerPoint 2007 XML", "odp": "odp"}
	loArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		f, ok := loFilter[to]
		if !ok {
			return nil, nil, fmt.Errorf("LibreOffice: formato no admitido %s", to)
		}
		prof := "file:///" + strings.TrimPrefix(filepath.ToSlash(filepath.Join(tmp, "perfil")), "/")
		return []string{"--headless", "--norestore", "--nolockcheck", "--nodefault", "-env:UserInstallation=" + prof, "--convert-to", f, "--outdir", filepath.Join(tmp, "out"), in}, nil, nil
	}
	pdName := map[string]string{"md": "gfm", "html": "html", "docx": "docx", "odt": "odt", "epub": "epub3", "rst": "rst", "tex": "latex", "org": "org", "adoc": "asciidoc", "txt": "plain"}
	pdIn2 := map[string]string{"md": "markdown", "html": "html", "docx": "docx", "odt": "odt", "rst": "rst", "tex": "latex", "org": "org", "epub": "epub"}
	pdArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		a := []string{"--sandbox", "-f", pdIn2[from], "-t", pdName[to], "-o", out, in}
		if to == "html" || to == "tex" {
			a = append([]string{"--standalone"}, a...)
		}
		return a, nil, nil
	}
	gsArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		a := []string{"-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET"}
		if from == "eps" {
			a = append(a, "-dEPSCrop")
		}
		switch to {
		case "pdf":
			a = append(a, "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6")
		case "png":
			a = append(a, "-sDEVICE=pngalpha", "-r150", "-dFirstPage=1", "-dLastPage=1", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4")
		}
		return append(a, "-sOutputFile="+out, in), nil, nil
	}
	imArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		var a []string
		if from == "svg" || from == "eps" {
			a = append(a, "-density", "150")
		}
		src := in
		if from == "psd" || from == "gif" || from == "tiff" {
			src += "[0]"
		}
		a = append(a, src)
		if o.MaxSide > 0 {
			a = append(a, "-resize", fmt.Sprintf("%dx%d>", o.MaxSide, o.MaxSide))
		}
		if to == "jpg" {
			a = append(a, "-background", "white", "-flatten")
		}
		a = append(a, "-quality", strconv.Itoa(q(o, 90)), out)
		return a, nil, nil
	}
	cbArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		a := []string{in, out}
		if to == "pdf" {
			a = append(a, "--paper-size", "a4", "--pdf-page-numbers")
		}
		return a, []string{"CALIBRE_CONFIG_DIRECTORY=" + filepath.Join(tmp, "calibre"), "CALIBRE_OVERRIDE_LANG=es"}, nil
	}
	fileeArgs := func(from, to, in, out, tmp string, o Options) ([]string, []string, error) {
		a := []string{"convert", in, "--to", to, "-o", filepath.Join(tmp, "out")}
		if o.Quality > 0 {
			a = append(a, "--quality", strconv.Itoa(o.Quality))
		}
		return a, nil, nil
	}
	collectOut := func(tmp, in, out, to string) error { return newestWith(filepath.Join(tmp, "out"), to, out) }

	pf := []string{`${ProgramFiles}`, `${ProgramFiles(x86)}`, `${LOCALAPPDATA}\Programs`}
	under := func(sub ...string) []string {
		var d []string
		for _, p := range pf {
			for _, s := range sub {
				d = append(d, filepath.Join(p, s))
			}
		}
		return d
	}
	return []*external{
		{id: "ffmpeg", name: "FFmpeg", formats: "Audio y vídeo: MP3, WAV, FLAC, OGG, OPUS, M4A, MP4, MKV, WEBM, MOV, AVI, vídeo a GIF", hint: "winget install Gyan.FFmpeg",
			bins: []string{"ffmpeg"}, fileeDir: "ffmpeg", dirs: append(under(`ffmpeg\bin`, `FFmpeg\bin`), "/usr/local/bin", "/opt/homebrew/bin", `C:\ffmpeg\bin`),
			edges: ffEdges, timeout: 60 * time.Minute, args: ffArgs},
		{id: "libreoffice", name: "LibreOffice", formats: "DOC, DOCX, ODT, RTF, XLS, XLSX, ODS, PPT, PPTX, ODP → PDF y entre formatos de Office", hint: "winget install TheDocumentFoundation.LibreOffice",
			bins: []string{"soffice"}, fileeDir: "libreoffice", dirs: append(under(`LibreOffice\program`, `LibreOffice*\program`), "/Applications/LibreOffice.app/Contents/MacOS", "/opt/libreoffice*/program", "/usr/lib/libreoffice/program"),
			edges: loEdges, timeout: 5 * time.Minute, args: loArgs, collect: collectOut},
		{id: "pandoc", name: "Pandoc", formats: "Markdown, HTML, DOCX, ODT, EPUB, reStructuredText, LaTeX, Org, AsciiDoc", hint: "winget install JohnMacFarlane.Pandoc",
			bins: []string{"pandoc"}, fileeDir: "pandoc", dirs: append(under(`Pandoc`), `${LOCALAPPDATA}\Pandoc`, "/opt/homebrew/bin", "/usr/local/bin"),
			edges: pdEdges, timeout: 3 * time.Minute, args: pdArgs},
		{id: "ghostscript", name: "Ghostscript", formats: "EPS, PS, AI → PDF y PNG; PDF → PNG", hint: "winget install ArtifexSoftware.GhostScript",
			bins: []string{"gswin64c", "gswin32c", "gs"}, fileeDir: "ghostscript", dirs: append(under(`gs\gs*\bin`), "/opt/homebrew/bin", "/usr/local/bin"),
			edges: gsEdges, timeout: 5 * time.Minute, args: gsArgs},
		{id: "imagemagick", name: "ImageMagick", formats: "HEIC, AVIF, PSD, TGA, JPEG 2000, JPEG XL, SVG → PNG, JPG, WEBP; a AVIF y JPEG XL", hint: "winget install ImageMagick.ImageMagick",
			bins: []string{"magick", "convert"}, dirs: append(under(`ImageMagick*`), "/opt/homebrew/bin", "/usr/local/bin"),
			edges: imEdges, timeout: 5 * time.Minute, args: imArgs},
		{id: "calibre", name: "calibre", formats: "Libros electrónicos: EPUB, MOBI, AZW3, FB2 → EPUB, MOBI, AZW3, PDF", hint: "winget install calibre.calibre",
			bins: []string{"ebook-convert"}, fileeDir: "calibre", dirs: append(under(`Calibre2`, `calibre`), "/Applications/calibre.app/Contents/MacOS", "/opt/calibre"),
			edges: cbEdges, timeout: 10 * time.Minute, args: cbArgs},
		{id: "filee", name: "Filee", formats: "Lo que los demás no cubren (HWP/HWPX, HEIC, PSD, CDR, AI, EMF, DWG…) con el convertidor Filee", hint: "winget install KnifeLemon.Filee",
			bins: []string{"filee", "filee-cli"}, dirs: append(under(`Filee`), `${LOCALAPPDATA}\Programs\Filee`, "/usr/local/bin", "/opt/homebrew/bin"),
			edges: fileeEdges, timeout: 30 * time.Minute, args: fileeArgs, collect: collectOut},
	}
}
