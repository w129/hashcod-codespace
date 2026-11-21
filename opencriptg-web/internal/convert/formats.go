package convert

// Formatos conocidos: tipo (para agrupar en el selector radial) y nombre legible.
var Kinds = map[string]string{
	"png": "image", "jpg": "image", "gif": "image", "bmp": "image", "tiff": "image", "webp": "image", "ico": "image",
	"heic": "image", "avif": "image", "psd": "image", "tga": "image", "jp2": "image", "jxl": "image", "svg": "vector",
	"eps": "vector", "ps": "vector", "ai": "vector", "emf": "vector", "wmf": "vector",
	"pdf": "document", "docx": "document", "doc": "document", "odt": "document", "rtf": "document", "wps": "document",
	"md": "text", "html": "text", "txt": "text", "rst": "text", "tex": "text", "org": "text", "adoc": "text",
	"xlsx": "sheet", "xls": "sheet", "ods": "sheet", "csv": "sheet", "tsv": "sheet",
	"pptx": "slides", "ppt": "slides", "odp": "slides",
	"json": "data", "yaml": "data", "toml": "data", "xml": "data",
	"epub": "ebook", "mobi": "ebook", "azw3": "ebook", "fb2": "ebook",
	"mp3": "audio", "wav": "audio", "flac": "audio", "ogg": "audio", "opus": "audio", "m4a": "audio", "aac": "audio",
	"mp4": "video", "mkv": "video", "webm": "video", "mov": "video", "avi": "video",
	"zip": "archive", "tar": "archive", "tgz": "archive", "gz": "archive",
	"hwp": "document", "hwpx": "document",
}

// KindName es el nombre de cada grupo en español.
var KindName = map[string]string{"image": "Imagen", "vector": "Vectorial", "document": "Documento", "text": "Texto y marcado",
	"sheet": "Hoja de cálculo", "slides": "Presentación", "data": "Datos", "ebook": "Libro electrónico", "audio": "Audio",
	"video": "Vídeo", "archive": "Comprimido"}

// Kind devuelve el tipo de un formato (o "other").
func Kind(f string) string {
	if k, ok := Kinds[Normalize(f)]; ok {
		return k
	}
	return "other"
}

// compat dice qué tipos de destino tienen sentido para cada tipo de origen (como las restricciones de aristas
// de Filee): evita rutas técnicamente posibles pero absurdas, como PNG → GIF → MP4 → MP3.
var compat = map[string]map[string]bool{
	"image":    {"image": true, "vector": true, "document": true},
	"vector":   {"vector": true, "image": true, "document": true},
	"document": {"document": true, "text": true, "image": true, "ebook": true, "slides": true},
	"text":     {"text": true, "document": true, "ebook": true},
	"sheet":    {"sheet": true, "data": true, "text": true, "document": true},
	"slides":   {"slides": true, "document": true, "text": true, "image": true},
	"data":     {"data": true, "sheet": true},
	"ebook":    {"ebook": true, "document": true, "text": true},
	"audio":    {"audio": true},
	"video":    {"video": true, "audio": true},
	"archive":  {"archive": true},
}

// onlyTo limita algunos tipos de destino a formatos concretos.
var onlyTo = map[string]map[string]map[string]bool{
	"image":  {"document": {"pdf": true}},
	"vector": {"document": {"pdf": true}},
	"sheet":  {"document": {"pdf": true}, "text": {"md": true, "html": true, "txt": true}},
	"slides": {"text": {"md": true, "txt": true}, "image": {"png": true}},
	"video":  {},
}

// Sensible dice si convertir from en to tiene sentido.
func Sensible(from, to string) bool {
	from, to = Normalize(from), Normalize(to)
	fk, tk := Kind(from), Kind(to)
	if tk == "archive" && (to == "zip" || to == "gz" || to == "tgz") {
		return true // comprimir vale para todo
	}
	if from == "gif" && (to == "mp4" || to == "webm") {
		return true
	}
	if fk == "video" && to == "gif" {
		return true
	}
	if fk == "other" || tk == "other" {
		return true
	}
	if !compat[fk][tk] {
		return false
	}
	if lim, ok := onlyTo[fk][tk]; ok && !lim[to] {
		return false
	}
	return true
}
