package main

// Reuniones: notas de reunión locales y cifradas (inspirado en Yogurt, MIT). Graba o sube audio, lo
// transcribe con el motor de voz local (Izwi), genera notas en Markdown con resumen, tareas y acuerdos,
// y permite preguntar a todas tus reuniones. Nada sale del equipo.

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"opencriptg.local/desktop/internal/docmd"
	"opencriptg.local/desktop/internal/meeting"
	"opencriptg.local/desktop/internal/store"
)

type meetReq struct {
	Action    string            `json:"action"`
	ID        int64             `json:"id"`
	Title     string            `json:"title"`
	Text      string            `json:"text"`     // transcripción pegada
	Audio     string            `json:"audio"`    // audio en base64 (data URL o crudo)
	Mime      string            `json:"mime"`     // tipo del audio
	Model     string            `json:"model"`    // modelo de transcripción
	Language  string            `json:"language"` // es, en, auto…
	SaveAudio bool              `json:"saveAudio"`
	Markdown  string            `json:"markdown"` // notas editadas a mano
	Names     map[string]string `json:"names"`    // renombrar hablantes
	Q         string            `json:"q"`        // pregunta
	Format    string            `json:"format"`
	Mode      string            `json:"mode"`
}

const meetMaxAudio = 200 << 20

func meetSummary(r store.MeetingRecord) map[string]any {
	return map[string]any{"id": r.ID, "ts": r.TS, "created": r.Created, "title": r.Title, "language": r.Language,
		"duration": r.Duration, "words": r.Words, "speakers": r.Speakers, "actions": r.Actions,
		"audioType": r.AudioType, "audioBytes": r.AudioBytes, "sha": r.SHA}
}

// meetBuild construye el registro desde una transcripción ya obtenida.
func (a *api) meetBuild(id int64, created, title string, tr *meeting.Transcript, audio []byte, mime string) (*store.MeetingRecord, *meeting.Notes, error) {
	if title == "" {
		title = meetTitleFrom(tr)
	}
	notes := meeting.Analyze(tr, title)
	trb, _ := json.Marshal(tr)
	nb, _ := json.Marshal(notes)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if created == "" {
		created = now
	}
	sum := sha256.Sum256([]byte(notes.Markdown))
	rec := store.MeetingRecord{ID: id, TS: now, Created: created, Title: title, Language: tr.Language, Duration: tr.Duration,
		Words: notes.Words, Speakers: notes.Speakers, Actions: len(notes.Actions), SHA: hex.EncodeToString(sum[:]),
		Markdown: notes.Markdown, Transcript: trb, Notes: nb}
	if len(audio) > 0 {
		rec.AudioType, rec.AudioBytes = mime, len(audio)
	}
	nid, err := a.db.PutMeeting(rec, audio)
	if err != nil {
		return nil, nil, err
	}
	rec.ID = nid
	return &rec, notes, nil
}

func meetTitleFrom(tr *meeting.Transcript) string {
	words := strings.Fields(tr.Text)
	if len(words) == 0 {
		return "Reunión " + time.Now().Format("2006-01-02")
	}
	if len(words) > 8 {
		words = words[:8]
	}
	t := strings.Join(words, " ")
	t = strings.TrimRight(t, ".,;:")
	return t
}

func decodeAudio(s string) ([]byte, error) {
	if i := strings.Index(s, ","); strings.HasPrefix(s, "data:") && i > 0 {
		s = s[i+1:]
	}
	return base64.StdEncoding.DecodeString(s)
}

func (a *api) meetingsAPI(q meetReq) (map[string]any, int, error) {
	if a.db == nil {
		return nil, 503, errors.New("la base de datos interna no está disponible")
	}
	switch q.Action {
	case "status":
		ok, models := izwiStatus()
		return map[string]any{"available": ok, "models": models, "url": izwiBase()}, 200, nil
	case "transcribe":
		raw, err := decodeAudio(q.Audio)
		if err != nil || len(raw) == 0 {
			return nil, 400, errors.New("audio no válido")
		}
		if len(raw) > meetMaxAudio {
			return nil, 400, errors.New("el audio supera 200 MB")
		}
		name := "reunion" + audioExt(q.Mime)
		body, err := izwiTranscribe(raw, name, q.Model, q.Language)
		if err != nil {
			return nil, 502, err
		}
		tr, err := meeting.ParseTranscript(body)
		if err != nil || strings.TrimSpace(tr.Text) == "" {
			return nil, 422, errors.New("no se reconoció voz en el audio")
		}
		var audio []byte
		if q.SaveAudio {
			audio = raw
		}
		rec, notes, err := a.meetBuild(0, "", q.Title, tr, audio, q.Mime)
		if err != nil {
			return nil, 500, err
		}
		return map[string]any{"meeting": meetSummary(*rec), "markdown": rec.Markdown, "notes": notes}, 200, nil
	case "importText":
		if strings.TrimSpace(q.Text) == "" {
			return nil, 400, errors.New("pega la transcripción")
		}
		tr, err := meeting.ParseTranscript([]byte(q.Text))
		if err != nil {
			return nil, 400, err
		}
		rec, notes, err := a.meetBuild(0, "", q.Title, tr, nil, "")
		if err != nil {
			return nil, 500, err
		}
		return map[string]any{"meeting": meetSummary(*rec), "markdown": rec.Markdown, "notes": notes}, 200, nil
	case "list":
		recs, err := a.db.MeetingList()
		if err != nil {
			return nil, 500, err
		}
		terms := strings.Fields(strings.ToLower(q.Q))
		out := []map[string]any{}
		for _, r := range recs {
			if len(terms) > 0 {
				hay := strings.ToLower(r.Title + " " + strings.Join(r.Speakers, " "))
				ok := true
				for _, t := range terms {
					if !strings.Contains(hay, t) {
						ok = false
						break
					}
				}
				if !ok {
					continue
				}
			}
			out = append(out, meetSummary(r))
		}
		return map[string]any{"meetings": out}, 200, nil
	case "get":
		r, err := a.db.Meeting(q.ID)
		if err != nil {
			return nil, 404, err
		}
		m := meetSummary(*r)
		m["markdown"], m["transcript"], m["notes"] = r.Markdown, r.Transcript, r.Notes
		m["hasAudio"] = r.AudioBytes > 0
		return map[string]any{"meeting": m}, 200, nil
	case "rename", "renameSpeakers":
		r, err := a.db.Meeting(q.ID)
		if err != nil {
			return nil, 404, err
		}
		var tr meeting.Transcript
		_ = json.Unmarshal(r.Transcript, &tr)
		title := r.Title
		if q.Action == "rename" && strings.TrimSpace(q.Title) != "" {
			title = strings.TrimSpace(q.Title)
		}
		if q.Action == "renameSpeakers" && len(q.Names) > 0 {
			tr.Rename(q.Names)
		}
		rec, notes, err := a.meetBuild(r.ID, r.Created, title, &tr, nil, "")
		if err != nil {
			return nil, 500, err
		}
		return map[string]any{"meeting": meetSummary(*rec), "markdown": rec.Markdown, "notes": notes}, 200, nil
	case "saveNotes":
		r, err := a.db.Meeting(q.ID)
		if err != nil {
			return nil, 404, err
		}
		if strings.TrimSpace(q.Markdown) == "" {
			return nil, 400, errors.New("notas vacías")
		}
		r.Markdown = q.Markdown
		r.TS = time.Now().UTC().Format(time.RFC3339Nano)
		sum := sha256.Sum256([]byte(q.Markdown))
		r.SHA = hex.EncodeToString(sum[:])
		if _, err := a.db.PutMeeting(*r, nil); err != nil {
			return nil, 500, err
		}
		return map[string]any{"meeting": meetSummary(*r)}, 200, nil
	case "delete":
		if err := a.db.DeleteMeeting(q.ID); err != nil {
			return nil, 500, err
		}
		return map[string]any{"deleted": q.ID}, 200, nil
	case "export":
		r, err := a.db.Meeting(q.ID)
		if err != nil {
			return nil, 404, err
		}
		base := mdName(r.Title)
		base = strings.TrimSuffix(base, ".md")
		data, name := []byte(r.Markdown), base+".md"
		if q.Format == "txt" {
			data, name = []byte(stripMD(r.Markdown)), base+".txt"
		}
		if q.Mode == "folder" {
			rel := "codes/reuniones/" + name
			abs, err := a.core.SafePath(rel)
			if err != nil {
				return nil, 400, err
			}
			if err := os.MkdirAll(filepath.Dir(abs), 0o700); err != nil {
				return nil, 500, err
			}
			if err := os.WriteFile(abs, data, 0o600); err != nil {
				return nil, 500, err
			}
			return map[string]any{"saved": map[string]string{"path": rel}}, 200, nil
		}
		target, cancelled, status, err := saveExternal(name, data, q.Mode)
		if err != nil {
			return nil, status, err
		}
		return map[string]any{"saved": target, "cancelled": cancelled}, 200, nil
	case "ask":
		return a.meetAsk(q.Q)
	}
	return nil, 400, errors.New("acción no válida")
}

// meetAsk responde una pregunta con las reuniones más relevantes (recuperación TF-IDF). Si hay un
// modelo local, redacta la respuesta citando; si no, devuelve los fragmentos (modo extractivo).
func (a *api) meetAsk(question string) (map[string]any, int, error) {
	question = strings.TrimSpace(question)
	if question == "" {
		return nil, 400, errors.New("escribe una pregunta")
	}
	recs, err := a.db.MeetingList()
	if err != nil {
		return nil, 500, err
	}
	type doc struct {
		rec  store.MeetingRecord
		full store.MeetingRecord
		vec  docmd.Vec
	}
	var docs []*doc
	var vs []docmd.Vec
	for _, r := range recs {
		full, err := a.db.Meeting(r.ID)
		if err != nil {
			continue
		}
		v := docmd.TermVec(full.Markdown)
		docs = append(docs, &doc{rec: r, full: *full, vec: v})
		vs = append(vs, v)
	}
	if len(docs) == 0 {
		return map[string]any{"answer": "", "sources": []any{}, "mode": "empty"}, 200, nil
	}
	qvec := docmd.TermVec(question)
	idf := docmd.IDF(append(vs, qvec))
	qw := docmd.Weighted(qvec, idf)
	type scored struct {
		d *doc
		s float64
	}
	var ranked []scored
	for _, d := range docs {
		ranked = append(ranked, scored{d, docmd.Cosine(qw, docmd.Weighted(d.vec, idf))})
	}
	sort.SliceStable(ranked, func(i, j int) bool { return ranked[i].s > ranked[j].s })
	var sources []map[string]any
	var ctx strings.Builder
	for i, r := range ranked {
		if i >= 4 || r.s <= 0.02 {
			break
		}
		snip := meetSnippet(r.d.full.Markdown, question)
		sources = append(sources, map[string]any{"id": r.d.rec.ID, "title": r.d.rec.Title, "ts": r.d.rec.TS, "score": r.s, "snippet": snip})
		fmt.Fprintf(&ctx, "### %s\n%s\n\n", r.d.rec.Title, clip(stripMD(r.d.full.Markdown), 2500))
	}
	if len(sources) == 0 {
		return map[string]any{"answer": "", "sources": []any{}, "mode": "none"}, 200, nil
	}
	if ok, _ := izwiStatus(); ok {
		sys := "Eres un asistente que responde SOLO con la información de las reuniones dadas, en español y de forma breve. Si la respuesta no está, dilo. Cita la reunión entre paréntesis."
		ans, err := izwiChat(sys, "Reuniones:\n\n"+ctx.String()+"\nPregunta: "+question, "")
		if err == nil && ans != "" {
			return map[string]any{"answer": ans, "sources": sources, "mode": "model"}, 200, nil
		}
	}
	return map[string]any{"answer": "", "sources": sources, "mode": "extractive"}, 200, nil
}

// meetSnippet elige la frase de las notas más parecida a la pregunta.
func meetSnippet(md, q string) string {
	idf := docmd.IDF([]docmd.Vec{docmd.TermVec(md), docmd.TermVec(q)})
	qw := docmd.Weighted(docmd.TermVec(q), idf)
	best, bestScore := "", -1.0
	for _, s := range docmd.Sentences(md) {
		sc := docmd.Cosine(qw, docmd.Weighted(docmd.TermVec(s), idf))
		if sc > bestScore {
			best, bestScore = s, sc
		}
	}
	return clip(best, 320)
}

func stripMD(md string) string {
	lines := strings.Split(md, "\n")
	var out []string
	for _, l := range lines {
		t := strings.TrimSpace(l)
		if t == "" || strings.HasPrefix(t, "|") {
			continue
		}
		t = strings.TrimLeft(t, "#-*> ")
		t = strings.NewReplacer("**", "", "__", "", "`", "", "[ ] ", "", "_", "").Replace(t)
		out = append(out, t)
	}
	return strings.Join(out, "\n")
}

func audioExt(mime string) string {
	switch {
	case strings.Contains(mime, "webm"):
		return ".webm"
	case strings.Contains(mime, "ogg"):
		return ".ogg"
	case strings.Contains(mime, "mp4"), strings.Contains(mime, "m4a"), strings.Contains(mime, "aac"):
		return ".m4a"
	case strings.Contains(mime, "mpeg"), strings.Contains(mime, "mp3"):
		return ".mp3"
	case strings.Contains(mime, "wav"):
		return ".wav"
	}
	return ".wav"
}

func (a *api) registerMeetings(mux *http.ServeMux) {
	mux.HandleFunc("/api/meetings", jsonHandler(a, 300<<20, a.meetingsAPI))
}
