package meeting

import "testing"

func TestParseVerbose(t *testing.T) {
	js := `{"language":"es","duration":42.5,"text":"","segments":[
	 {"start":0,"end":5,"speaker":"SPEAKER_00","text":"Buenos días a todos."},
	 {"start":5,"end":12,"speaker":"SPEAKER_01","text":"Hola. Hay que entregar el informe para el viernes."},
	 {"start":12,"end":18,"speaker":"SPEAKER_00","text":"Acordamos que Ana preparará el presupuesto."}]}`
	tr, err := ParseTranscript([]byte(js))
	if err != nil {
		t.Fatal(err)
	}
	if len(tr.Segments) != 3 || tr.Segments[0].Speaker != "Hablante 1" || tr.Segments[1].Speaker != "Hablante 2" {
		t.Fatalf("segmentos: %+v", tr.Segments)
	}
	if tr.Text == "" {
		t.Fatal("texto vacío")
	}
	n := Analyze(tr, "Reunión de equipo")
	if len(n.Actions) == 0 {
		t.Fatalf("sin tareas: %+v", n)
	}
	if len(n.Decisions) == 0 {
		t.Fatalf("sin acuerdos: %+v", n)
	}
	if n.Actions[0].Text != "Hay que entregar el informe para el viernes." {
		t.Fatalf("tarea: %+v", n.Actions[0])
	}
	if n.Decisions[0] != "Acordamos que Ana preparará el presupuesto." {
		t.Fatalf("acuerdo: %+v", n.Decisions)
	}
	tr.Rename(map[string]string{"Hablante 1": "Luis"})
	if tr.Segments[0].Speaker != "Luis" {
		t.Fatalf("rename: %+v", tr.Segments[0])
	}
}

func TestParseWords(t *testing.T) {
	js := `{"words":[{"word":"Hola","start":0,"end":0.5,"speaker":"0"},{"word":"equipo","start":0.6,"end":1,"speaker":"0"},{"word":"vale","start":1.2,"end":1.6,"speaker":"1"}]}`
	tr, _ := ParseTranscript([]byte(js))
	if len(tr.Segments) != 2 || tr.Segments[0].Text != "Hola equipo" || tr.Segments[1].Speaker != "Hablante 2" {
		t.Fatalf("palabras: %+v", tr.Segments)
	}
}

func TestPlainText(t *testing.T) {
	tr, _ := ParseTranscript([]byte("Esto es una nota. Tenemos que llamar al cliente mañana."))
	n := Analyze(tr, "Nota")
	if len(n.Actions) == 0 {
		t.Fatalf("sin tareas: %+v", n)
	}
}
