// A small, real stack machine (Forth-style) interpreter: freestanding C, compiled straight to WebAssembly
// with clang + wasm-ld (no emscripten, no libc — this file IS the whole runtime). One exported function,
// `run`, takes a program as text and returns its printed output as text; everything else (the stack, the
// dictionary of words defined with `: name ... ;`) lives only for that one call.
//
// Words: integer literals; + - * / mod; dup drop swap over rot; = < > <> ; . .s emit cr space ; if ... else
// ... then ; : name ... ; (define a new word); ( comment ) and \ line-comment.

typedef unsigned char u8;
typedef unsigned int u32;
typedef int i32;

#define STACK_MAX 256
#define DICT_MAX 64
#define DICT_WORD_MAX 32
#define DICT_BODY_MAX 128
#define TOKEN_MAX 32

static i32 stack[STACK_MAX];
static i32 sp; // points at the next free slot

static void push(i32 v) { if (sp < STACK_MAX) stack[sp++] = v; }
static i32 pop(void) { return sp > 0 ? stack[--sp] : 0; }

// --- output buffer (written directly into the caller-supplied memory region) ---
static u8 *out;
static u32 out_cap;
static u32 out_len;

static void emit_char(char c) { if (out_len < out_cap) out[out_len++] = (u8)c; }
static void emit_str(const char *s) { while (*s) emit_char(*s++); }
static void emit_int(i32 v) {
  if (v < 0) { emit_char('-'); v = -v; }
  char digits[12]; int n = 0;
  if (v == 0) digits[n++] = '0';
  while (v > 0) { digits[n++] = (char)('0' + (v % 10)); v /= 10; }
  while (n > 0) emit_char(digits[--n]);
}

// --- dictionary: user-defined words, each a list of tokens copied verbatim from the source ---
static char dict_name[DICT_MAX][DICT_WORD_MAX];
static char dict_body[DICT_MAX][DICT_BODY_MAX][TOKEN_MAX];
static int dict_body_len[DICT_MAX];
static int dict_count;

static int str_eq(const char *a, const char *b) {
  while (*a && *b) { if (*a != *b) return 0; a++; b++; }
  return *a == *b;
}
static void str_copy(char *dst, const char *src, int cap) {
  int i = 0; while (src[i] && i < cap - 1) { dst[i] = src[i]; i++; } dst[i] = 0;
}
static int is_digit(char c) { return c >= '0' && c <= '9'; }

// --- tokenizer over the source text ---
static const char *src;
static u32 src_len, src_pos;

static int next_token(char *out_tok, int cap) {
  // Skips whitespace, line comments ("\ ..." to end of line) and bracketed comments ("( ... )").
  for (;;) {
    while (src_pos < src_len && (src[src_pos] == ' ' || src[src_pos] == '\t' || src[src_pos] == '\n' || src[src_pos] == '\r')) src_pos++;
    if (src_pos < src_len && src[src_pos] == '\\') { while (src_pos < src_len && src[src_pos] != '\n') src_pos++; continue; }
    if (src_pos < src_len && src[src_pos] == '(') { while (src_pos < src_len && src[src_pos] != ')') src_pos++; if (src_pos < src_len) src_pos++; continue; }
    break;
  }
  if (src_pos >= src_len) return 0;
  int n = 0;
  while (src_pos < src_len && src[src_pos] != ' ' && src[src_pos] != '\t' && src[src_pos] != '\n' && src[src_pos] != '\r') {
    if (n < cap - 1) out_tok[n++] = src[src_pos];
    src_pos++;
  }
  out_tok[n] = 0;
  return 1;
}

static int parse_int(const char *tok, i32 *value) {
  int i = 0, neg = 0; i32 v = 0;
  if (tok[0] == '-' && tok[1]) { neg = 1; i = 1; }
  if (!tok[i]) return 0;
  for (; tok[i]; i++) { if (!is_digit(tok[i])) return 0; v = v * 10 + (tok[i] - '0'); }
  *value = neg ? -v : v;
  return 1;
}

static int find_word(const char *name) {
  for (int i = dict_count - 1; i >= 0; i--) if (str_eq(dict_name[i], name)) return i;
  return -1;
}

static int error_flag; // set once on an unknown word / malformed program; `run` reports it in the output

#define FLAT_MAX (DICT_BODY_MAX * 4)
static const char *flat[FLAT_MAX];
static char flat_storage[FLAT_MAX][TOKEN_MAX];

static void exec_tokens(const char **toks, int count); // forward decl for user-defined word bodies

static void exec_one(const char *tok) {
  i32 v;
  if (parse_int(tok, &v)) { push(v); return; }
  if (str_eq(tok, "+")) { i32 b = pop(), a = pop(); push(a + b); return; }
  if (str_eq(tok, "-")) { i32 b = pop(), a = pop(); push(a - b); return; }
  if (str_eq(tok, "*")) { i32 b = pop(), a = pop(); push(a * b); return; }
  if (str_eq(tok, "/")) { i32 b = pop(), a = pop(); push(b != 0 ? a / b : 0); return; }
  if (str_eq(tok, "mod")) { i32 b = pop(), a = pop(); push(b != 0 ? a % b : 0); return; }
  if (str_eq(tok, "dup")) { i32 a = pop(); push(a); push(a); return; }
  if (str_eq(tok, "drop")) { pop(); return; }
  if (str_eq(tok, "swap")) { i32 b = pop(), a = pop(); push(b); push(a); return; }
  if (str_eq(tok, "over")) { i32 b = pop(), a = pop(); push(a); push(b); push(a); return; }
  if (str_eq(tok, "rot")) { i32 c = pop(), b = pop(), a = pop(); push(b); push(c); push(a); return; }
  if (str_eq(tok, "=")) { i32 b = pop(), a = pop(); push(a == b ? -1 : 0); return; }
  if (str_eq(tok, "<")) { i32 b = pop(), a = pop(); push(a < b ? -1 : 0); return; }
  if (str_eq(tok, ">")) { i32 b = pop(), a = pop(); push(a > b ? -1 : 0); return; }
  if (str_eq(tok, "<>")) { i32 b = pop(), a = pop(); push(a != b ? -1 : 0); return; }
  if (str_eq(tok, ".")) { emit_int(pop()); emit_char(' '); return; }
  if (str_eq(tok, ".s")) {
    emit_char('<'); emit_int(sp); emit_str("> ");
    for (int i = 0; i < sp; i++) { emit_int(stack[i]); emit_char(' '); }
    return;
  }
  if (str_eq(tok, "emit")) { emit_char((char)pop()); return; }
  if (str_eq(tok, "cr")) { emit_char('\n'); return; }
  if (str_eq(tok, "space")) { emit_char(' '); return; }
  int w = find_word(tok);
  if (w >= 0) {
    const char *toks[DICT_BODY_MAX];
    for (int i = 0; i < dict_body_len[w]; i++) toks[i] = dict_body[w][i];
    exec_tokens(toks, dict_body_len[w]);
    return;
  }
  error_flag = 1;
  emit_str("? palabra desconocida: "); emit_str(tok); emit_char('\n');
}

// Runs a flat list of already-tokenized words (used both for the top-level program, after `if`/`else`/`then`
// have been resolved into skip-ranges, and for executing a user-defined word's body).
static void exec_tokens(const char **toks, int count) {
  for (int i = 0; i < count && !error_flag; i++) {
    const char *tok = toks[i];
    if (str_eq(tok, "if")) {
      i32 cond = pop();
      int depth = 1, j = i + 1, else_at = -1, then_at = -1;
      for (; j < count; j++) {
        if (str_eq(toks[j], "if")) depth++;
        else if (str_eq(toks[j], "then")) { depth--; if (depth == 0) { then_at = j; break; } }
        else if (str_eq(toks[j], "else") && depth == 1 && else_at < 0) else_at = j;
      }
      if (then_at < 0) { error_flag = 1; emit_str("? 'if' sin 'then'\n"); return; }
      if (cond != 0) exec_tokens(toks + i + 1, (else_at >= 0 ? else_at : then_at) - (i + 1));
      else if (else_at >= 0) exec_tokens(toks + else_at + 1, then_at - (else_at + 1));
      i = then_at;
      continue;
    }
    exec_one(tok);
  }
}

// Exported entry point: program text in memory[in_ptr..in_ptr+in_len), output text written to
// memory[out_ptr..out_ptr+out_cap), returns how many output bytes were written (caps silently on overflow).
__attribute__((visibility("default")))
__attribute__((export_name("run")))
u32 run(u8 *in_ptr, u32 in_len, u8 *out_ptr, u32 out_cap_arg) {
  sp = 0; dict_count = 0; error_flag = 0;
  out = out_ptr; out_cap = out_cap_arg; out_len = 0;
  src = (const char *)in_ptr; src_len = in_len; src_pos = 0;

  char tok[TOKEN_MAX];
  // Flatten the whole program into a token list first (so `if/else/then` can look ahead, same as exec_tokens
  // does for a word body), except that `: name ... ;` definitions are captured into the dictionary instead
  // of being pushed into that list.
  int flat_n = 0;
  while (next_token(tok, TOKEN_MAX)) {
    if (str_eq(tok, ":")) {
      if (!next_token(tok, TOKEN_MAX)) { error_flag = 1; emit_str("? ':' sin nombre\n"); break; }
      if (dict_count >= DICT_MAX) { error_flag = 1; emit_str("? demasiadas palabras definidas\n"); break; }
      int w = dict_count++;
      str_copy(dict_name[w], tok, DICT_WORD_MAX);
      int bn = 0;
      while (next_token(tok, TOKEN_MAX) && !str_eq(tok, ";")) {
        if (bn < DICT_BODY_MAX) { str_copy(dict_body[w][bn], tok, TOKEN_MAX); bn++; }
      }
      dict_body_len[w] = bn;
      continue;
    }
    if (flat_n < FLAT_MAX) { str_copy(flat_storage[flat_n], tok, TOKEN_MAX); flat[flat_n] = flat_storage[flat_n]; flat_n++; }
  }
  exec_tokens(flat, flat_n);
  return out_len;
}
