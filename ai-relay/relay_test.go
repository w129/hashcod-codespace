package main

import (
	"encoding/json"
	"strings"
	"testing"
)

type rec struct{ events []string }

func (r *rec) emit(event string, v any) {
	b, _ := json.Marshal(v)
	r.events = append(r.events, event+" "+string(b))
}

// Formato documentado por OpenAI (Chat Completions con stream y herramientas), en trozos como llegan.
const openAIStream = `data: {"id":"c1","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{"content":"Hola"},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{"content":", mundo"},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_abc","type":"function","function":{"name":"read_file","arguments":""}}]},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"name\":"}}]},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"main.js\"}"}}]},"finish_reason":null}]}

data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}

data: {"id":"c1","choices":[],"usage":{"prompt_tokens":120,"completion_tokens":18,"total_tokens":138}}

data: [DONE]

`

func TestRelayOpenAI(t *testing.T) {
	r := &rec{}
	if err := relayOpenAI(strings.NewReader(openAIStream), r); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`text {"t":"Hola"}`,
		`text {"t":", mundo"}`,
		`tool {"arguments":"{\"name\":\"main.js\"}","id":"call_abc","name":"read_file"}`,
		`usage {"input":120,"output":18}`,
		`done {"finish":"tool_calls"}`,
	}
	if strings.Join(r.events, "\n") != strings.Join(want, "\n") {
		t.Fatalf("eventos:\n%s", strings.Join(r.events, "\n"))
	}
}

// Perplexity: texto, fuentes (search_results) y razonamiento (DeepSeek reasoner manda reasoning_content).
func TestRelayOpenAICitationsAndReasoning(t *testing.T) {
	s := `data: {"choices":[{"delta":{"reasoning_content":"pienso"}}]}

data: {"choices":[{"delta":{"content":"Respuesta [1]"}}],"search_results":[{"title":"Ejemplo","url":"https://example.com/a"}],"citations":["https://example.com/a","https://example.com/b"]}

data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":7}}

data: [DONE]
`
	r := &rec{}
	_ = relayOpenAI(strings.NewReader(s), r)
	got := strings.Join(r.events, "\n")
	for _, w := range []string{`reasoning {"t":"pienso"}`, `text {"t":"Respuesta [1]"}`, `citations {"sources":[{"title":"","url":"https://example.com/a"},{"title":"","url":"https://example.com/b"}]}`, `usage {"input":5,"output":7}`, `done {"finish":"stop"}`} {
		if !strings.Contains(got, w) {
			t.Fatalf("falta %s en:\n%s", w, got)
		}
	}
}

// Formato documentado por Anthropic (Messages con stream): texto y una herramienta con su entrada en trozos.
const anthropicStream = `event: message_start
data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude","stop_reason":null,"usage":{"input_tokens":472,"output_tokens":2}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Voy a leer"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"read_file","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"name\": \"REA"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"DME.md\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":89}}

event: message_stop
data: {"type":"message_stop"}

`

func TestRelayAnthropic(t *testing.T) {
	r := &rec{}
	if err := relayAnthropic(strings.NewReader(anthropicStream), r); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`text {"t":"Voy a leer"}`,
		`tool {"arguments":"{\"name\": \"README.md\"}","id":"toolu_01","name":"read_file"}`,
		`usage {"input":472,"output":89}`,
		`done {"finish":"tool_calls"}`,
	}
	if strings.Join(r.events, "\n") != strings.Join(want, "\n") {
		t.Fatalf("eventos:\n%s", strings.Join(r.events, "\n"))
	}
}

func TestRelayAnthropicError(t *testing.T) {
	s := "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n"
	r := &rec{}
	_ = relayAnthropic(strings.NewReader(s), r)
	if len(r.events) != 1 || r.events[0] != `error {"message":"Overloaded"}` {
		t.Fatalf("eventos: %v", r.events)
	}
}

// La conversación en el formato propio se convierte al de Anthropic: system aparte, herramientas como tool_use, y los resultados
// seguidos en un mismo mensaje del usuario.
func TestAnthropicBody(t *testing.T) {
	cr := &ChatRequest{Provider: "claude", Model: "claude-sonnet-5-5", System: "Eres útil.", Messages: []Msg{
		{Role: "user", Content: "Lee dos archivos"},
		{Role: "assistant", Content: "Leo.", ToolCalls: []ToolCall{{ID: "t1", Name: "read_file", Arguments: `{"name":"a.js"}`}, {ID: "t2", Name: "read_file", Arguments: `{"name":"b.js"}`}}},
		{Role: "tool", ToolCallID: "t1", Content: "uno"},
		{Role: "tool", ToolCallID: "t2", Content: "dos"},
	}, Tools: []Tool{{Name: "read_file", Description: "Lee", Parameters: json.RawMessage(`{"type":"object"}`)}}}
	if msg := cr.validate(); msg != "" {
		t.Fatal(msg)
	}
	b, _ := json.Marshal(anthropicBody(cr))
	got := string(b)
	for _, w := range []string{`"system":"Eres útil."`, `{"id":"t1","input":{"name":"a.js"},"name":"read_file","type":"tool_use"}`,
		`{"content":[{"content":"uno","tool_use_id":"t1","type":"tool_result"},{"content":"dos","tool_use_id":"t2","type":"tool_result"}],"role":"user"}`,
		`"tools":[{"description":"Lee","input_schema":{"type":"object"},"name":"read_file"}]`, `"stream":true`, `"max_tokens":8192`} {
		if !strings.Contains(got, w) {
			t.Fatalf("falta %s en %s", w, got)
		}
	}
}

func TestOpenAIBody(t *testing.T) {
	cr := &ChatRequest{Provider: "chatgpt", Model: "gpt-5", System: "S", Messages: []Msg{
		{Role: "user", Content: "hola"},
		{Role: "assistant", ToolCalls: []ToolCall{{ID: "c1", Name: "list_files"}}},
		{Role: "tool", ToolCallID: "c1", Content: "[]"},
	}}
	b, _ := json.Marshal(openAIBody(providers["chatgpt"], cr))
	got := string(b)
	for _, w := range []string{`{"content":"S","role":"system"}`, `{"content":null,"role":"assistant","tool_calls":[{"function":{"arguments":"{}","name":"list_files"},"id":"c1","type":"function"}]}`,
		`{"content":"[]","role":"tool","tool_call_id":"c1"}`, `"stream_options":{"include_usage":true}`} {
		if !strings.Contains(got, w) {
			t.Fatalf("falta %s en %s", w, got)
		}
	}
	// Perplexity no admite herramientas ni stream_options.
	cr2 := &ChatRequest{Provider: "perplexity", Model: "sonar", Messages: []Msg{{Role: "user", Content: "x"}}, Tools: []Tool{{Name: "a", Parameters: json.RawMessage(`{}`)}}}
	if msg := cr2.validate(); !strings.Contains(msg, "no admite herramientas") {
		t.Fatalf("perplexity con herramientas: %q", msg)
	}
}

func TestValidate(t *testing.T) {
	bad := []ChatRequest{
		{Provider: "otro", Model: "x", Messages: []Msg{{Role: "user", Content: "a"}}},
		{Provider: "claude", Model: "../../etc", Messages: []Msg{{Role: "user", Content: "a"}}},
		{Provider: "claude", Model: "claude", Messages: nil},
		{Provider: "claude", Model: "claude", Messages: []Msg{{Role: "system", Content: "a"}}},
		{Provider: "claude", Model: "claude", Messages: []Msg{{Role: "user", Content: strings.Repeat("x", maxChars+1)}}},
	}
	for i, r := range bad {
		if r.validate() == "" {
			t.Fatalf("debió rechazar el caso %d", i)
		}
	}
}

func TestProviderMessage(t *testing.T) {
	cases := map[string]string{
		`{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`:                           "invalid x-api-key",
		`{"error":{"message":"Incorrect API key provided: sk-...","type":"invalid_request_error"}}`:                        "Incorrect API key provided: sk-...",
		`[{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}]`: "API key not valid. Please pass a valid API key.",
		`{"message":"Unauthorized"}`:  "Unauthorized",
		`{"error":"Bad credentials"}`: "Bad credentials",
		`<html>bad gateway</html>`:    "",
	}
	for in, want := range cases {
		if got := providerMessage([]byte(in)); got != want {
			t.Fatalf("%s → %q, quería %q", in, got, want)
		}
	}
}

func TestParseModels(t *testing.T) {
	got := parseModels(providers["chatgpt"], []byte(`{"data":[{"id":"gpt-5"},{"id":"text-embedding-3-small"},{"id":"whisper-1"},{"id":"o3"},{"id":"dall-e-3"}]}`))
	if strings.Join(got, ",") != "gpt-5,o3" {
		t.Fatalf("chatgpt: %v", got)
	}
	got = parseModels(providers["gemini"], []byte(`{"data":[{"id":"models/gemini-2.5-flash"},{"id":"models/text-embedding-004"}]}`))
	if strings.Join(got, ",") != "gemini-2.5-flash" {
		t.Fatalf("gemini: %v", got)
	}
	got = parseModels(providers["copilot"], []byte(`[{"id":"openai/gpt-4.1","name":"GPT-4.1"},{"id":"cohere/cohere-embed-v3-english"}]`))
	if strings.Join(got, ",") != "openai/gpt-4.1" {
		t.Fatalf("copilot: %v", got)
	}
}

func TestLoopbackOnly(t *testing.T) {
	for in, want := range map[string]string{"http://127.0.0.1:9000": "http://127.0.0.1:9000", "https://127.0.0.1:9000": "", "http://example.com:80": "", "http://127.0.0.1": "", "http://127.0.0.1:9/x": "", "": ""} {
		if got := loopbackOnly(in); got != want {
			t.Fatalf("%q → %q", in, got)
		}
	}
}
