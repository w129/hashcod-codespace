package main

// Lee la respuesta en vivo de cada proveedor (SSE) y la pasa al navegador en un formato único:
//   text {t}            trozo de la respuesta
//   reasoning {t}       trozo del razonamiento (DeepSeek reasoner, Claude con pensamiento)
//   tool {id,name,arguments}  una llamada a herramienta, completa
//   citations {urls}    fuentes (Perplexity)
//   usage {input,output}
//   done {finish}       stop | tool_calls | length
//   error {message}

import (
	"bufio"
	"encoding/json"
	"io"
	"sort"
	"strings"
)

type emitter interface {
	emit(event string, v any)
}

func newScanner(r io.Reader) *bufio.Scanner {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	return sc
}

// dataLines entrega el contenido de cada línea «data:» del SSE.
func dataLines(r io.Reader, fn func(data string) bool) error {
	sc := newScanner(r)
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		if !fn(strings.TrimSpace(strings.TrimPrefix(line, "data:"))) {
			return nil
		}
	}
	return sc.Err()
}

// ── OpenAI y compatibles ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type oaChunk struct {
	Choices []struct {
		Delta struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content"`
			Reasoning        string `json:"reasoning"`
			ToolCalls        []struct {
				Index    *int   `json:"index"`
				ID       string `json:"id"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"delta"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens     int `json:"prompt_tokens"`
		CompletionTokens int `json:"completion_tokens"`
	} `json:"usage"`
	Citations     []string `json:"citations"`
	SearchResults []struct {
		URL   string `json:"url"`
		Title string `json:"title"`
	} `json:"search_results"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func relayOpenAI(r io.Reader, out emitter) error {
	type acc struct {
		id, name string
		args     strings.Builder
	}
	calls := map[int]*acc{}
	finish := ""
	var usage *[2]int
	var cites []map[string]string
	citeSeen := map[string]bool{}
	addCite := func(url, title string) {
		if url == "" || citeSeen[url] || len(cites) >= 40 {
			return
		}
		citeSeen[url] = true
		cites = append(cites, map[string]string{"url": url, "title": title})
	}
	err := dataLines(r, func(data string) bool {
		if data == "[DONE]" {
			return false
		}
		var c oaChunk
		if json.Unmarshal([]byte(data), &c) != nil {
			return true
		}
		if c.Error != nil && c.Error.Message != "" {
			out.emit("error", map[string]any{"message": c.Error.Message})
			return false
		}
		for _, ch := range c.Choices {
			if ch.Delta.Content != "" {
				out.emit("text", map[string]any{"t": ch.Delta.Content})
			}
			if t := ch.Delta.ReasoningContent + ch.Delta.Reasoning; t != "" {
				out.emit("reasoning", map[string]any{"t": t})
			}
			for i, tc := range ch.Delta.ToolCalls {
				idx := i
				if tc.Index != nil {
					idx = *tc.Index
				}
				a := calls[idx]
				if a == nil {
					a = &acc{}
					calls[idx] = a
				}
				if tc.ID != "" {
					a.id = tc.ID
				}
				if tc.Function.Name != "" {
					a.name = tc.Function.Name
				}
				a.args.WriteString(tc.Function.Arguments)
			}
			if ch.FinishReason != "" {
				finish = ch.FinishReason
			}
		}
		if c.Usage != nil {
			usage = &[2]int{c.Usage.PromptTokens, c.Usage.CompletionTokens}
		}
		for _, u := range c.Citations {
			addCite(u, "")
		}
		for _, s := range c.SearchResults {
			addCite(s.URL, s.Title)
		}
		return true
	})
	idx := make([]int, 0, len(calls))
	for i := range calls {
		idx = append(idx, i)
	}
	sort.Ints(idx)
	for n, i := range idx {
		a := calls[i]
		id := a.id
		if id == "" {
			id = "call_" + string(rune('a'+n))
		}
		out.emit("tool", map[string]any{"id": id, "name": a.name, "arguments": a.args.String()})
	}
	if len(cites) > 0 {
		out.emit("citations", map[string]any{"sources": cites})
	}
	if usage != nil {
		out.emit("usage", map[string]any{"input": usage[0], "output": usage[1]})
	}
	if len(calls) > 0 && (finish == "" || finish == "stop") {
		finish = "tool_calls"
	}
	if finish == "" {
		finish = "stop"
	}
	out.emit("done", map[string]any{"finish": finish})
	return err
}

// ── Anthropic ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type anEvent struct {
	Type    string `json:"type"`
	Index   int    `json:"index"`
	Message *struct {
		Usage struct {
			InputTokens              int `json:"input_tokens"`
			CacheReadInputTokens     int `json:"cache_read_input_tokens"`
			CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
		} `json:"usage"`
	} `json:"message"`
	ContentBlock *struct {
		Type string `json:"type"`
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"content_block"`
	Delta *struct {
		Type        string `json:"type"`
		Text        string `json:"text"`
		PartialJSON string `json:"partial_json"`
		Thinking    string `json:"thinking"`
		StopReason  string `json:"stop_reason"`
	} `json:"delta"`
	Usage *struct {
		OutputTokens int `json:"output_tokens"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func relayAnthropic(r io.Reader, out emitter) error {
	type acc struct {
		id, name string
		args     strings.Builder
	}
	blocks := map[int]*acc{}
	order := []int{}
	input, output := 0, 0
	stop := ""
	failed := false
	err := dataLines(r, func(data string) bool {
		var e anEvent
		if json.Unmarshal([]byte(data), &e) != nil {
			return true
		}
		switch e.Type {
		case "message_start":
			if e.Message != nil {
				input = e.Message.Usage.InputTokens + e.Message.Usage.CacheReadInputTokens + e.Message.Usage.CacheCreationInputTokens
			}
		case "content_block_start":
			if e.ContentBlock != nil && e.ContentBlock.Type == "tool_use" {
				blocks[e.Index] = &acc{id: e.ContentBlock.ID, name: e.ContentBlock.Name}
				order = append(order, e.Index)
			}
		case "content_block_delta":
			if e.Delta == nil {
				break
			}
			switch e.Delta.Type {
			case "text_delta":
				if e.Delta.Text != "" {
					out.emit("text", map[string]any{"t": e.Delta.Text})
				}
			case "thinking_delta":
				if e.Delta.Thinking != "" {
					out.emit("reasoning", map[string]any{"t": e.Delta.Thinking})
				}
			case "input_json_delta":
				if a := blocks[e.Index]; a != nil {
					a.args.WriteString(e.Delta.PartialJSON)
				}
			}
		case "message_delta":
			if e.Delta != nil && e.Delta.StopReason != "" {
				stop = e.Delta.StopReason
			}
			if e.Usage != nil {
				output = e.Usage.OutputTokens
			}
		case "error":
			msg := "Claude devolvió un error."
			if e.Error != nil && e.Error.Message != "" {
				msg = e.Error.Message
			}
			out.emit("error", map[string]any{"message": msg})
			failed = true
			return false
		case "message_stop":
			return false
		}
		return true
	})
	if failed {
		return err
	}
	for _, i := range order {
		a := blocks[i]
		args := a.args.String()
		if strings.TrimSpace(args) == "" {
			args = "{}"
		}
		out.emit("tool", map[string]any{"id": a.id, "name": a.name, "arguments": args})
	}
	out.emit("usage", map[string]any{"input": input, "output": output})
	finish := map[string]string{"tool_use": "tool_calls", "max_tokens": "length", "end_turn": "stop", "stop_sequence": "stop"}[stop]
	if finish == "" {
		finish = "stop"
	}
	out.emit("done", map[string]any{"finish": finish})
	return err
}

// ── Errores del proveedor ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// providerMessage saca el mensaje de error de las respuestas de los proveedores ({error:{message}}, {error:"…"}, {message},
// [{error:{message}}] de Google).
func providerMessage(raw []byte) string {
	var a struct {
		Error   json.RawMessage `json:"error"`
		Message string          `json:"message"`
		Detail  string          `json:"detail"`
	}
	msg := ""
	if json.Unmarshal(raw, &a) == nil {
		var inner struct {
			Message string `json:"message"`
		}
		var s string
		switch {
		case len(a.Error) > 0 && json.Unmarshal(a.Error, &inner) == nil && inner.Message != "":
			msg = inner.Message
		case len(a.Error) > 0 && json.Unmarshal(a.Error, &s) == nil:
			msg = s
		case a.Message != "":
			msg = a.Message
		case a.Detail != "":
			msg = a.Detail
		}
	} else {
		var list []struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &list) == nil && len(list) > 0 {
			msg = list[0].Error.Message
		}
	}
	if msg == "" {
		msg = strings.TrimSpace(string(raw))
		if strings.HasPrefix(msg, "<") {
			msg = ""
		}
	}
	msg = strings.Join(strings.Fields(msg), " ")
	if len(msg) > 300 {
		msg = msg[:300] + "…"
	}
	return msg
}

func friendlyError(p provider, status int) string {
	switch {
	case status == 401 || status == 403:
		return "La clave de " + p.Name + " no es válida o no tiene permiso para este modelo."
	case status == 404:
		return "Ese modelo no existe en " + p.Name + " o tu clave no tiene acceso a él."
	case status == 402 || status == 429:
		return "Llegaste al límite de uso o se acabó el saldo de tu cuenta de " + p.Name + "."
	case status == 400 || status == 422:
		return p.Name + " rechazó la petición."
	case status >= 500:
		return "El servicio de " + p.Name + " falló. Inténtalo de nuevo en un momento."
	}
	return p.Name + " respondió con un error."
}
