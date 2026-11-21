package meeting

import (
	"regexp"
	"strings"

	"opencriptg.local/desktop/internal/docmd"
)

// Notes son las notas de una reunión listas para guardar.
type Notes struct {
	Title     string   `json:"title"`
	Summary   []string `json:"summary"`
	Keywords  []string `json:"keywords"`
	Actions   []Action `json:"actions"`
	Decisions []string `json:"decisions"`
	Speakers  []string `json:"speakers"`
	Words     int      `json:"words"`
	Markdown  string   `json:"markdown"`
}

// Action es una tarea detectada, con su posible responsable.
type Action struct {
	Owner string `json:"owner,omitempty"`
	Text  string `json:"text"`
}

var (
	reAction   = regexp.MustCompile(`(?i)\b(hay que|tenemos que|tienes que|tengo que|hace falta|queda pendiente|pendiente de|habría que|debemos|deberíamos|se encargará de|se encarga de|te encargas de|me encargo de|vamos a|voy a|para (?:el |la |mañana|la semana|el lunes|el martes|el miércoles|el jueves|el viernes))`)
	reDecision = regexp.MustCompile(`(?i)\b(acordamos|hemos acordado|decidimos|hemos decidido|se decide|se acuerda|se aprueba|aprobamos|quedamos en|concluimos|la decisión es)`)
	reOwner    = regexp.MustCompile(`(?i)^([A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)\s+(?:se encarga|se encargará|va a|hará|preparará|enviará|revisará|tiene que|debe)\b`)
)

// Analyze genera las notas: resume (TextRank), saca palabras clave, tareas y acuerdos.
func Analyze(t *Transcript, title string) *Notes {
	md := t.Text
	idf := docmd.IDF([]docmd.Vec{docmd.TermVec(md)})
	sents, keys := docmd.Summary(md, idf, 6, 10)
	n := &Notes{Title: strings.TrimSpace(title), Summary: sents, Keywords: keys, Speakers: t.Speakers()}
	n.Words = len(strings.Fields(md))
	seenA, seenD := map[string]bool{}, map[string]bool{}
	for _, s := range docmd.Sentences(md) {
		clean := strings.TrimSpace(s)
		low := strings.ToLower(clean)
		if reDecision.MatchString(low) {
			if !seenD[low] && len(n.Decisions) < 20 {
				seenD[low] = true
				n.Decisions = append(n.Decisions, clean)
			}
			continue
		}
		if reAction.MatchString(low) {
			if seenA[low] || len(n.Actions) >= 30 {
				continue
			}
			seenA[low] = true
			a := Action{Text: clean}
			if m := reOwner.FindStringSubmatch(clean); m != nil {
				a.Owner = m[1]
			}
			n.Actions = append(n.Actions, a)
		}
	}
	n.Markdown = n.build(t)
	return n
}

func (n *Notes) build(t *Transcript) string {
	var b strings.Builder
	title := n.Title
	if title == "" {
		title = "Reunión"
	}
	b.WriteString("# " + title + "\n")
	if len(n.Speakers) > 0 {
		b.WriteString("\n**Participantes:** " + strings.Join(n.Speakers, ", ") + "  \n")
	}
	if t.Duration > 0 {
		b.WriteString("**Duración:** " + clock(t.Duration) + "  \n")
	}
	if len(n.Summary) > 0 {
		b.WriteString("\n## Resumen\n\n")
		for _, s := range n.Summary {
			b.WriteString("- " + s + "\n")
		}
	}
	if len(n.Decisions) > 0 {
		b.WriteString("\n## Acuerdos\n\n")
		for _, d := range n.Decisions {
			b.WriteString("- " + d + "\n")
		}
	}
	if len(n.Actions) > 0 {
		b.WriteString("\n## Tareas\n\n")
		for _, a := range n.Actions {
			if a.Owner != "" {
				b.WriteString("- [ ] **" + a.Owner + ":** " + a.Text + "\n")
			} else {
				b.WriteString("- [ ] " + a.Text + "\n")
			}
		}
	}
	if len(n.Keywords) > 0 {
		b.WriteString("\n**Temas:** " + strings.Join(n.Keywords, " · ") + "\n")
	}
	b.WriteString("\n## Transcripción\n\n")
	if len(t.Segments) > 0 {
		lastSp := ""
		for _, s := range t.Segments {
			if s.Speaker != "" && s.Speaker != lastSp {
				b.WriteString("\n**" + s.Speaker + "** _(" + clock(s.Start) + ")_  \n")
				lastSp = s.Speaker
			}
			b.WriteString(s.Text)
			if !strings.HasSuffix(s.Text, "\n") {
				b.WriteString(" ")
			}
		}
		b.WriteString("\n")
	} else {
		b.WriteString(t.Text + "\n")
	}
	return b.String()
}
