package main

// Puente con un motor de voz local compatible con la API de OpenAI (Izwi, o cualquier servidor
// OpenAI-compatible en 127.0.0.1). Solo el servidor Go habla con él; la interfaz no.
// La dirección se toma de OCG_IZWI_URL (por defecto http://127.0.0.1:8080). El audio nunca sale del equipo.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"
)

func izwiBase() string {
	if u := strings.TrimSpace(os.Getenv("OCG_IZWI_URL")); u != "" {
		return strings.TrimRight(u, "/")
	}
	return "http://127.0.0.1:8080"
}

func izwiKey() string {
	if k := strings.TrimSpace(os.Getenv("OCG_IZWI_KEY")); k != "" {
		return k
	}
	return "not-needed"
}

var izwiClient = &http.Client{Timeout: 10 * time.Minute}

// izwiStatus comprueba si el motor de voz responde y con qué modelos.
func izwiStatus() (bool, []string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", izwiBase()+"/v1/models", nil)
	req.Header.Set("Authorization", "Bearer "+izwiKey())
	resp, err := izwiClient.Do(req)
	if err != nil {
		return false, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return resp.StatusCode < 500, nil
	}
	var r struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = json.Unmarshal(b, &r)
	var ms []string
	for _, m := range r.Data {
		ms = append(ms, m.ID)
	}
	return true, ms
}

// izwiTranscribe envía el audio al motor y devuelve el JSON de la transcripción (verbose_json).
func izwiTranscribe(audio []byte, filename, model, language string) ([]byte, error) {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if filename == "" {
		filename = "audio.wav"
	}
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		return nil, err
	}
	if _, err := fw.Write(audio); err != nil {
		return nil, err
	}
	if model == "" {
		model = "Parakeet-TDT-0.6B-v3"
	}
	_ = mw.WriteField("model", model)
	_ = mw.WriteField("response_format", "verbose_json")
	_ = mw.WriteField("timestamp_granularities[]", "segment")
	if language != "" && language != "auto" {
		_ = mw.WriteField("language", language)
	}
	mw.Close()
	req, err := http.NewRequest("POST", izwiBase()+"/v1/audio/transcriptions", &buf)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+izwiKey())
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := izwiClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("no se pudo contactar con el motor de voz en %s: %w", izwiBase(), err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("el motor de voz respondió %d: %s", resp.StatusCode, clip(string(body), 200))
	}
	return body, nil
}

// izwiChat pide al modelo local una respuesta a partir de un contexto; devuelve el texto o error.
func izwiChat(system, user, model string) (string, error) {
	if model == "" {
		model = "Qwen3.5-1.7B"
	}
	payload := map[string]any{
		"model":       model,
		"temperature": 0.2,
		"max_tokens":  700,
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": user},
		},
	}
	b, _ := json.Marshal(payload)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "POST", izwiBase()+"/v1/chat/completions", bytes.NewReader(b))
	req.Header.Set("Authorization", "Bearer "+izwiKey())
	req.Header.Set("Content-Type", "application/json")
	resp, err := izwiClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("no se pudo contactar con el modelo local: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode != 200 {
		return "", errors.New("el modelo local no está disponible")
	}
	var r struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(body, &r); err != nil || len(r.Choices) == 0 {
		return "", errors.New("respuesta del modelo no válida")
	}
	return strings.TrimSpace(r.Choices[0].Message.Content), nil
}
