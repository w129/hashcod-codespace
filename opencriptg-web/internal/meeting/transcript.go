// Package meeting convierte la transcripción de una reunión (formato compatible con la API de OpenAI /
// Izwi: texto, segmentos con tiempos y hablante) en notas en Markdown, con resumen, palabras clave,
// acuerdos y tareas. Todo es local; aquí no hay red: el servidor Go hace de puente con Izwi.
package meeting

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

// Segment es un tramo hablado.
type Segment struct {
	Start   float64 `json:"start"`
	End     float64 `json:"end"`
	Speaker string  `json:"speaker,omitempty"`
	Text    string  `json:"text"`
}

// Transcript es el resultado de transcribir el audio.
type Transcript struct {
	Language string    `json:"language,omitempty"`
	Duration float64   `json:"duration,omitempty"`
	Text     string    `json:"text"`
	Segments []Segment `json:"segments,omitempty"`
}

// rawTranscript admite las variantes que devuelven Whisper/Izwi (verbose_json) y la diarización.
type rawTranscript struct {
	Language string  `json:"language"`
	Duration float64 `json:"duration"`
	Text     string  `json:"text"`
	Segments []struct {
		Start   float64 `json:"start"`
		End     float64 `json:"end"`
		Text    string  `json:"text"`
		Speaker string  `json:"speaker"`
	} `json:"segments"`
	Words []struct {
		Word    string  `json:"word"`
		Start   float64 `json:"start"`
		End     float64 `json:"end"`
		Speaker string  `json:"speaker"`
	} `json:"words"`
}

// ParseTranscript lee la respuesta de la API de transcripción (JSON) o, si no es JSON, texto plano.
func ParseTranscript(data []byte) (*Transcript, error) {
	s := strings.TrimSpace(string(data))
	if s == "" {
		return nil, fmt.Errorf("transcripción vacía")
	}
	if s[0] != '{' {
		return &Transcript{Text: s}, nil
	}
	var r rawTranscript
	if err := json.Unmarshal(data, &r); err != nil {
		return &Transcript{Text: s}, nil
	}
	t := &Transcript{Language: r.Language, Duration: r.Duration, Text: strings.TrimSpace(r.Text)}
	for _, s := range r.Segments {
		txt := strings.TrimSpace(s.Text)
		if txt == "" {
			continue
		}
		t.Segments = append(t.Segments, Segment{Start: s.Start, End: s.End, Speaker: normSpeaker(s.Speaker), Text: txt})
	}
	if len(t.Segments) == 0 && len(r.Words) > 0 { // solo palabras con hablante: se agrupan en turnos
		t.Segments = groupWords(r.Words)
	}
	if t.Text == "" {
		var b strings.Builder
		for _, s := range t.Segments {
			b.WriteString(s.Text)
			b.WriteByte(' ')
		}
		t.Text = strings.TrimSpace(b.String())
	}
	if t.Duration == 0 && len(t.Segments) > 0 {
		t.Duration = t.Segments[len(t.Segments)-1].End
	}
	return t, nil
}

func normSpeaker(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	// "SPEAKER_00" / "spk0" / "0" → "Hablante 1"
	if m := regexp.MustCompile(`(?i)(?:speaker|spk|hablante)[ _-]?(\d+)`).FindStringSubmatch(s); m != nil {
		var n int
		fmt.Sscanf(m[1], "%d", &n)
		return fmt.Sprintf("Hablante %d", n+1)
	}
	if regexp.MustCompile(`^\d+$`).MatchString(s) {
		var n int
		fmt.Sscanf(s, "%d", &n)
		return fmt.Sprintf("Hablante %d", n+1)
	}
	return s
}

func groupWords(words []struct {
	Word    string  `json:"word"`
	Start   float64 `json:"start"`
	End     float64 `json:"end"`
	Speaker string  `json:"speaker"`
}) []Segment {
	var segs []Segment
	var cur *Segment
	for _, w := range words {
		sp := normSpeaker(w.Speaker)
		if cur == nil || cur.Speaker != sp {
			segs = append(segs, Segment{Start: w.Start, End: w.End, Speaker: sp})
			cur = &segs[len(segs)-1]
		}
		if cur.Text != "" && !strings.HasPrefix(w.Word, " ") {
			cur.Text += " "
		}
		cur.Text += strings.TrimSpace(w.Word)
		cur.End = w.End
	}
	for i := range segs {
		segs[i].Text = strings.TrimSpace(segs[i].Text)
	}
	return segs
}

// Speakers devuelve los hablantes en el orden en que aparecen.
func (t *Transcript) Speakers() []string {
	var out []string
	seen := map[string]bool{}
	for _, s := range t.Segments {
		if s.Speaker != "" && !seen[s.Speaker] {
			seen[s.Speaker] = true
			out = append(out, s.Speaker)
		}
	}
	return out
}

// Rename cambia el nombre de los hablantes (p. ej. "Hablante 1" → "Ana").
func (t *Transcript) Rename(names map[string]string) {
	for i := range t.Segments {
		if n, ok := names[t.Segments[i].Speaker]; ok && strings.TrimSpace(n) != "" {
			t.Segments[i].Speaker = strings.TrimSpace(n)
		}
	}
}

func clock(sec float64) string {
	if sec < 0 {
		sec = 0
	}
	s := int(sec + 0.5)
	h, m, ss := s/3600, (s%3600)/60, s%60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, ss)
	}
	return fmt.Sprintf("%d:%02d", m, ss)
}
