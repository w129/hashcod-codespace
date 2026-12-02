package main

// Catálogo fijo de las IA de la barra de la página de comienzo (components/ai-orbit.js). Las direcciones salen de aquí, nunca del
// navegador: el relevo no puede usarse para llamar a otro sitio.

import (
	"encoding/json"
	"regexp"
	"strings"
)

type provider struct {
	ID          string
	Name        string
	Kind        string // "anthropic" o "openai" (API compatible con OpenAI)
	Base        string
	ChatPath    string
	ModelsPath  string // vacío: el proveedor no tiene lista de modelos
	ModelsBase  string // si la lista vive en otro host (GitHub Models)
	Auth        string // "x-api-key" o "bearer"
	StreamUsage bool   // admite stream_options.include_usage
	Tools       bool   // admite herramientas (function calling)
	Defaults    []string
}

var providers = map[string]provider{
	"claude": {ID: "claude", Name: "Claude", Kind: "anthropic", Base: "https://api.anthropic.com", ChatPath: "/v1/messages", ModelsPath: "/v1/models",
		Auth: "x-api-key", Tools: true, Defaults: []string{"claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"}},
	"chatgpt": {ID: "chatgpt", Name: "ChatGPT", Kind: "openai", Base: "https://api.openai.com", ChatPath: "/v1/chat/completions", ModelsPath: "/v1/models",
		Auth: "bearer", StreamUsage: true, Tools: true, Defaults: []string{"gpt-5", "gpt-5-mini", "gpt-4.1"}},
	"gemini": {ID: "gemini", Name: "Gemini", Kind: "openai", Base: "https://generativelanguage.googleapis.com", ChatPath: "/v1beta/openai/chat/completions",
		ModelsPath: "/v1beta/openai/models", Auth: "bearer", StreamUsage: true, Tools: true, Defaults: []string{"gemini-2.5-pro", "gemini-2.5-flash"}},
	"mistral": {ID: "mistral", Name: "Mistral", Kind: "openai", Base: "https://api.mistral.ai", ChatPath: "/v1/chat/completions", ModelsPath: "/v1/models",
		Auth: "bearer", Tools: true, Defaults: []string{"mistral-large-latest", "mistral-medium-latest", "codestral-latest"}},
	"deepseek": {ID: "deepseek", Name: "DeepSeek", Kind: "openai", Base: "https://api.deepseek.com", ChatPath: "/chat/completions", ModelsPath: "/models",
		Auth: "bearer", StreamUsage: true, Tools: true, Defaults: []string{"deepseek-chat", "deepseek-reasoner"}},
	"grok": {ID: "grok", Name: "Grok", Kind: "openai", Base: "https://api.x.ai", ChatPath: "/v1/chat/completions", ModelsPath: "/v1/models",
		Auth: "bearer", StreamUsage: true, Tools: true, Defaults: []string{"grok-4", "grok-3-mini"}},
	"meta": {ID: "meta", Name: "Meta AI", Kind: "openai", Base: "https://api.llama.com", ChatPath: "/compat/v1/chat/completions", ModelsPath: "/compat/v1/models",
		Auth: "bearer", Tools: true, Defaults: []string{"Llama-4-Maverick-17B-128E-Instruct-FP8", "Llama-3.3-70B-Instruct"}},
	"perplexity": {ID: "perplexity", Name: "Perplexity", Kind: "openai", Base: "https://api.perplexity.ai", ChatPath: "/chat/completions",
		Auth: "bearer", Defaults: []string{"sonar", "sonar-pro", "sonar-reasoning-pro"}},
	"qwen": {ID: "qwen", Name: "Qwen", Kind: "openai", Base: "https://dashscope-intl.aliyuncs.com", ChatPath: "/compatible-mode/v1/chat/completions",
		ModelsPath: "/compatible-mode/v1/models", Auth: "bearer", StreamUsage: true, Tools: true, Defaults: []string{"qwen-max", "qwen-plus", "qwen-turbo"}},
	// Copilot no tiene una API pública con clave: se usa GitHub Models (un token de GitHub con permiso «models»).
	"copilot": {ID: "copilot", Name: "Copilot", Kind: "openai", Base: "https://models.github.ai", ChatPath: "/inference/chat/completions",
		ModelsPath: "/catalog/models", Auth: "bearer", Tools: true, Defaults: []string{"openai/gpt-4.1", "openai/gpt-4.1-mini", "meta/Llama-4-Maverick-17B-128E-Instruct-FP8"}},
}

// ── Lo que manda el navegador (formato propio, parecido al de OpenAI) ─────────────────────────────────────────────────────────────

type ToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type Msg struct {
	Role       string     `json:"role"` // user | assistant | tool
	Content    string     `json:"content"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
}

type Tool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}

type ChatRequest struct {
	Provider  string `json:"provider"`
	Model     string `json:"model"`
	System    string `json:"system"`
	Messages  []Msg  `json:"messages"`
	Tools     []Tool `json:"tools"`
	MaxTokens int    `json:"max_tokens"`
}

var (
	modelOK = regexp.MustCompile(`^[A-Za-z0-9._:/@+\-]{1,160}$`)
	toolOK  = regexp.MustCompile(`^[a-zA-Z0-9_\-]{1,64}$`)
)

const (
	maxMessages = 400
	maxChars    = 1_500_000
	maxTools    = 24
)

// validate devuelve un mensaje en español si la petición no sirve.
func (r *ChatRequest) validate() string {
	p, ok := providers[r.Provider]
	if !ok {
		return "Esa IA no está en la lista."
	}
	if !modelOK.MatchString(r.Model) || strings.Contains(r.Model, "..") {
		return "El nombre del modelo no es válido."
	}
	if len(r.Messages) == 0 || len(r.Messages) > maxMessages {
		return "La conversación está vacía o es demasiado larga."
	}
	total := len(r.System)
	for _, m := range r.Messages {
		switch m.Role {
		case "user", "assistant", "tool":
		default:
			return "Hay un mensaje con un rol desconocido."
		}
		total += len(m.Content)
		for _, c := range m.ToolCalls {
			total += len(c.Arguments)
			if !toolOK.MatchString(c.Name) {
				return "Hay una herramienta con un nombre no válido."
			}
		}
	}
	if total > maxChars {
		return "La conversación es demasiado larga: empieza una nueva."
	}
	if len(r.Tools) > maxTools {
		return "Demasiadas herramientas."
	}
	for _, t := range r.Tools {
		if !toolOK.MatchString(t.Name) || !json.Valid(t.Parameters) {
			return "Hay una herramienta no válida."
		}
	}
	if len(r.Tools) > 0 && !p.Tools {
		return p.Name + " no admite herramientas: apaga «Archivos del editor»."
	}
	if r.MaxTokens < 0 || r.MaxTokens > 64000 {
		r.MaxTokens = 0
	}
	return ""
}

// ── Cuerpo para la API compatible con OpenAI ──────────────────────────────────────────────────────────────────────────────────────

func openAIBody(p provider, r *ChatRequest) map[string]any {
	msgs := make([]map[string]any, 0, len(r.Messages)+1)
	if strings.TrimSpace(r.System) != "" {
		msgs = append(msgs, map[string]any{"role": "system", "content": r.System})
	}
	for _, m := range r.Messages {
		switch m.Role {
		case "tool":
			msgs = append(msgs, map[string]any{"role": "tool", "tool_call_id": m.ToolCallID, "content": m.Content})
		case "assistant":
			o := map[string]any{"role": "assistant", "content": m.Content}
			if len(m.ToolCalls) > 0 {
				calls := make([]map[string]any, 0, len(m.ToolCalls))
				for _, c := range m.ToolCalls {
					args := c.Arguments
					if strings.TrimSpace(args) == "" {
						args = "{}"
					}
					calls = append(calls, map[string]any{"id": c.ID, "type": "function", "function": map[string]any{"name": c.Name, "arguments": args}})
				}
				o["tool_calls"] = calls
				if m.Content == "" {
					o["content"] = nil
				}
			}
			msgs = append(msgs, o)
		default:
			msgs = append(msgs, map[string]any{"role": "user", "content": m.Content})
		}
	}
	body := map[string]any{"model": r.Model, "messages": msgs, "stream": true}
	if p.StreamUsage {
		body["stream_options"] = map[string]any{"include_usage": true}
	}
	if len(r.Tools) > 0 {
		tools := make([]map[string]any, 0, len(r.Tools))
		for _, t := range r.Tools {
			tools = append(tools, map[string]any{"type": "function", "function": map[string]any{"name": t.Name, "description": t.Description, "parameters": t.Parameters}})
		}
		body["tools"] = tools
	}
	if r.MaxTokens > 0 {
		body["max_tokens"] = r.MaxTokens
	}
	return body
}

// ── Cuerpo para la API de Anthropic (Messages) ────────────────────────────────────────────────────────────────────────────────────

func anthropicBody(r *ChatRequest) map[string]any {
	msgs := make([]map[string]any, 0, len(r.Messages))
	for _, m := range r.Messages {
		switch m.Role {
		case "tool":
			block := map[string]any{"type": "tool_result", "tool_use_id": m.ToolCallID, "content": m.Content}
			// Varios resultados seguidos van en un mismo mensaje del usuario, como pide Anthropic.
			if n := len(msgs); n > 0 && msgs[n-1]["role"] == "user" {
				if blocks, ok := msgs[n-1]["content"].([]map[string]any); ok && len(blocks) > 0 && blocks[0]["type"] == "tool_result" {
					msgs[n-1]["content"] = append(blocks, block)
					continue
				}
			}
			msgs = append(msgs, map[string]any{"role": "user", "content": []map[string]any{block}})
		case "assistant":
			blocks := []map[string]any{}
			if m.Content != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": m.Content})
			}
			for _, c := range m.ToolCalls {
				var input any = map[string]any{}
				if strings.TrimSpace(c.Arguments) != "" {
					if err := json.Unmarshal([]byte(c.Arguments), &input); err != nil {
						input = map[string]any{}
					}
				}
				blocks = append(blocks, map[string]any{"type": "tool_use", "id": c.ID, "name": c.Name, "input": input})
			}
			if len(blocks) == 0 {
				blocks = append(blocks, map[string]any{"type": "text", "text": "…"})
			}
			msgs = append(msgs, map[string]any{"role": "assistant", "content": blocks})
		default:
			msgs = append(msgs, map[string]any{"role": "user", "content": m.Content})
		}
	}
	maxTokens := r.MaxTokens
	if maxTokens == 0 {
		maxTokens = 8192
	}
	body := map[string]any{"model": r.Model, "max_tokens": maxTokens, "messages": msgs, "stream": true}
	if strings.TrimSpace(r.System) != "" {
		body["system"] = r.System
	}
	if len(r.Tools) > 0 {
		tools := make([]map[string]any, 0, len(r.Tools))
		for _, t := range r.Tools {
			tools = append(tools, map[string]any{"name": t.Name, "description": t.Description, "input_schema": t.Parameters})
		}
		body["tools"] = tools
	}
	return body
}

// ── Lista de modelos ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

var notChat = regexp.MustCompile(`(?i)(embed|tts|whisper|dall-e|moderation|audio|realtime|transcri|image|speech|rerank|davinci|babbage|search-preview|computer-use|codex-mini)`)

// parseModels saca los ids de las respuestas de /models ({data:[{id}]}, o una lista [{id}] como el catálogo de GitHub Models).
func parseModels(p provider, raw []byte) []string {
	var ids []string
	var wrapped struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &wrapped) == nil && len(wrapped.Data) > 0 {
		for _, d := range wrapped.Data {
			ids = append(ids, d.ID)
		}
	} else {
		var list []struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(raw, &list) == nil {
			for _, d := range list {
				ids = append(ids, d.ID)
			}
		}
	}
	out := make([]string, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimPrefix(id, "models/")
		if id == "" || seen[id] || !modelOK.MatchString(id) || notChat.MatchString(id) {
			continue
		}
		if p.ID == "chatgpt" && !(strings.HasPrefix(id, "gpt-") || strings.HasPrefix(id, "o1") || strings.HasPrefix(id, "o3") || strings.HasPrefix(id, "o4") || strings.HasPrefix(id, "chatgpt")) {
			continue
		}
		seen[id] = true
		out = append(out, id)
		if len(out) >= 200 {
			break
		}
	}
	return out
}
