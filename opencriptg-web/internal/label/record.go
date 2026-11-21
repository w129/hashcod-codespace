package label

import (
	"bytes"
	"compress/flate"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode/utf8"
)

// Website es el enlace fijo del pie de la etiqueta.
const Website = "hashcodcodespace.dev"

// QRPrefix identifica el archivo de etiqueta dentro del QR.
const QRPrefix = "OCGL1:"

// Label es el contenido estructurado de una etiqueta.
type Label struct {
	Ref          string `json:"ref"`
	Date         string `json:"date"`
	Created      string `json:"created"`
	Tracking     string `json:"tracking"`
	TrackingType string `json:"trackingType"`
	Number       string `json:"number"`
	PrivateKey   string `json:"privateKey"`
	KeyType      string `json:"keyType"`
	ToName       string `json:"toName"`
	ToPhone      string `json:"toPhone"`
	ToAddress    string `json:"toAddress"`
	QRCaption    string `json:"qrCaption"`
	Route        string `json:"route"`
	City         string `json:"city"`
	Note         string `json:"note"`
	Category     string `json:"category"`
	Pcs          string `json:"pcs"`
	Qty          string `json:"qty"`
	GW           string `json:"gw"`
	ST           string `json:"st"`
	Call         string `json:"call"`
	DNI          string `json:"dni"`
	FileSize     string `json:"fileSize"`
	AssetID      string `json:"assetId"`
	AssetFP      string `json:"assetFingerprint"`
}

// Signed es el archivo .ocglabel: la etiqueta, la clave pública del emisor y la firma Ed25519.
type Signed struct {
	Format    string `json:"format"`
	Label     Label  `json:"label"`
	PublicKey string `json:"publicKey"`
	KeyFP     string `json:"keyFingerprint"`
	Signature string `json:"signature"`
	Website   string `json:"website"`
}

func (l *Label) fields() []*string {
	return []*string{&l.Ref, &l.Date, &l.Created, &l.Tracking, &l.TrackingType, &l.Number, &l.PrivateKey, &l.KeyType,
		&l.ToName, &l.ToPhone, &l.ToAddress, &l.QRCaption, &l.Route, &l.City, &l.Note, &l.Category, &l.Pcs, &l.Qty, &l.GW, &l.ST, &l.Call, &l.DNI, &l.FileSize, &l.AssetID, &l.AssetFP}
}

var limits = []int{24, 10, 25, 48, 40, 32, 48, 40, 60, 24, 240, 24, 12, 48, 60, 16, 8, 8, 10, 8, 24, 24, 24, 48, 16}
var names = []string{"referencia", "fecha", "creada", "código de seguimiento", "tipo", "numeraje", "private key", "tipo",
	"nombre", "teléfono", "dirección", "texto del QR", "ruta", "ciudad", "nota", "categoría", "piezas", "cantidad", "peso", "ST", "llamar", "DNI", "tamaño de archivo", "code del activo", "huella del code"}

// Normalize recorta espacios, comprueba longitudes y caracteres.
func (l *Label) Normalize() error {
	for i, p := range l.fields() {
		s := strings.TrimSpace(strings.ReplaceAll(*p, "\x1f", " "))
		if i != 10 {
			s = strings.Join(strings.Fields(s), " ")
		} else {
			s = strings.ReplaceAll(s, "\r", "")
		}
		if !utf8.ValidString(s) {
			return fmt.Errorf("%s: texto no válido", names[i])
		}
		if utf8.RuneCountInString(s) > limits[i] {
			return fmt.Errorf("%s: máximo %d caracteres", names[i], limits[i])
		}
		*p = s
	}
	for _, c := range []struct{ v, n string }{{l.Tracking, "código de seguimiento"}, {l.PrivateKey, "private key"}} {
		if c.v == "" {
			return errors.New("falta el " + c.n)
		}
		for i := 0; i < len(c.v); i++ {
			if c.v[i] < 32 || c.v[i] > 126 {
				return errors.New(c.n + ": el código de barras solo admite ASCII imprimible")
			}
		}
	}
	if l.Number == "" {
		return errors.New("escribe el numeraje")
	}
	return nil
}

func (l *Label) canonical() []byte {
	var parts []string
	for _, p := range l.fields() {
		parts = append(parts, *p)
	}
	return []byte(strings.Join(parts, "\x1f"))
}

func message(l *Label) []byte { return append([]byte("OCGL/1\n"), l.canonical()...) }

// NewRef genera una referencia: HC- + AAMMDD + 10 caracteres Crockford Base32.
func NewRef(t time.Time) string {
	const a = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	b := make([]byte, 10)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = a[int(b[i])%32]
	}
	return "HC-" + t.Format("060102") + string(b)
}

func KeyFP(pub ed25519.PublicKey) string { h := sha256.Sum256(pub); return hex.EncodeToString(h[:8]) }

// Sign firma la etiqueta con la semilla Ed25519 del emisor.
func Sign(l Label, seed []byte) Signed {
	priv := ed25519.NewKeyFromSeed(seed)
	pub := priv.Public().(ed25519.PublicKey)
	sig := ed25519.Sign(priv, message(&l))
	return Signed{Format: "OpencriptG Label 1", Label: l, PublicKey: hex.EncodeToString(pub), KeyFP: KeyFP(pub), Signature: hex.EncodeToString(sig), Website: Website}
}

// Verify comprueba la firma del archivo.
func (s *Signed) Verify() bool {
	pub, err := hex.DecodeString(s.PublicKey)
	sig, err2 := hex.DecodeString(s.Signature)
	if err != nil || err2 != nil || len(pub) != ed25519.PublicKeySize || len(sig) != ed25519.SignatureSize {
		return false
	}
	return ed25519.Verify(pub, message(&s.Label), sig)
}

// QRText empaqueta el archivo para el QR: versión ‖ clave pública ‖ firma ‖ deflate(campos), en Base45.
func (s *Signed) QRText() (string, error) {
	pub, _ := hex.DecodeString(s.PublicKey)
	sig, _ := hex.DecodeString(s.Signature)
	if len(pub) != 32 || len(sig) != 64 {
		return "", errors.New("firma incompleta")
	}
	var z bytes.Buffer
	w, _ := flate.NewWriter(&z, flate.BestCompression)
	_, _ = w.Write(s.Label.canonical())
	_ = w.Close()
	bin := append([]byte{1}, pub...)
	bin = append(bin, sig...)
	bin = append(bin, z.Bytes()...)
	return QRPrefix + Base45(bin), nil
}

// ParseQR reconstruye el archivo a partir del texto del QR.
func ParseQR(text string) (*Signed, error) {
	if !strings.HasPrefix(text, QRPrefix) {
		return nil, errors.New("no es una etiqueta OpencriptG")
	}
	bin, err := Unbase45(text[len(QRPrefix):])
	if err != nil {
		return nil, err
	}
	if len(bin) < 98 || bin[0] != 1 {
		return nil, errors.New("versión de etiqueta desconocida")
	}
	raw, err := io.ReadAll(io.LimitReader(flate.NewReader(bytes.NewReader(bin[97:])), 8<<10))
	if err != nil {
		return nil, errors.New("datos de la etiqueta dañados")
	}
	parts := strings.Split(string(raw), "\x1f")
	var l Label
	f := l.fields()
	// las etiquetas anteriores no tenían DNI ni tamaño de archivo
	for len(parts) < len(f) && len(parts) >= 21 {
		parts = append(parts, "")
	}
	if len(parts) != len(f) {
		return nil, errors.New("campos de la etiqueta incompletos")
	}
	for i, p := range f {
		*p = parts[i]
	}
	pub := ed25519.PublicKey(bin[1:33])
	return &Signed{Format: "OpencriptG Label 1", Label: l, PublicKey: hex.EncodeToString(pub), KeyFP: KeyFP(pub), Signature: hex.EncodeToString(bin[33:97]), Website: Website}, nil
}

const b45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

// Base45 (RFC 9285): cabe en el modo alfanumérico del QR.
func Base45(b []byte) string {
	var sb strings.Builder
	for i := 0; i+1 < len(b); i += 2 {
		n := int(b[i])*256 + int(b[i+1])
		sb.WriteByte(b45[n%45])
		sb.WriteByte(b45[(n/45)%45])
		sb.WriteByte(b45[n/2025])
	}
	if len(b)%2 == 1 {
		n := int(b[len(b)-1])
		sb.WriteByte(b45[n%45])
		sb.WriteByte(b45[n/45])
	}
	return sb.String()
}

func Unbase45(s string) ([]byte, error) {
	val := func(c byte) int { return strings.IndexByte(b45, c) }
	var out []byte
	for i := 0; i < len(s); {
		rem := len(s) - i
		if rem == 1 {
			return nil, errors.New("Base45 incompleto")
		}
		c, d := val(s[i]), val(s[i+1])
		if c < 0 || d < 0 {
			return nil, errors.New("carácter Base45 no válido")
		}
		if rem >= 3 {
			e := val(s[i+2])
			if e < 0 {
				return nil, errors.New("carácter Base45 no válido")
			}
			n := c + d*45 + e*2025
			if n > 0xFFFF {
				return nil, errors.New("Base45 fuera de rango")
			}
			out = append(out, byte(n>>8), byte(n))
			i += 3
		} else {
			n := c + d*45
			if n > 0xFF {
				return nil, errors.New("Base45 fuera de rango")
			}
			out = append(out, byte(n))
			i += 2
		}
	}
	return out, nil
}
