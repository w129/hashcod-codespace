import { byId, closeOverlay, copyText, esc, openOverlay, whenReady } from './ui';

const OVERLAY = 'dynamoToolOverlay';
const KEY_STORAGE = 'dynamo_api_key';

interface DynamoResponse {
  status?: string;
  error?: string;
  message?: string;
  kv_cache_hit?: boolean;
  latency_ms?: number;
  throughput_tok_s?: number;
  auth_key_masked?: string;
  content?: string;
  tokens_generated?: number;
  markdown?: string;
}

let currentMarkdown = '';

function storedKey(): string {
  try { return localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; }
}

function setTabStyle(btn: HTMLElement | null, active: boolean): void {
  if (!btn) return;
  btn.style.background = active ? '#76B900' : 'transparent';
  btn.style.color = active ? '#050b00' : '#94a3b8';
}

function showTab(tab: string): void {
  const markdown = tab === 'markdown';
  const stream = byId('dynStreamOutput');
  const md = byId('dynMarkdownOutput');
  if (stream) stream.style.display = markdown ? 'none' : 'block';
  if (md) md.style.display = markdown ? 'block' : 'none';
  setTabStyle(byId('dynTabStreamBtn'), !markdown);
  setTabStyle(byId('dynTabMdBtn'), markdown);
}

function openWindow(e?: Event): void {
  if (!openOverlay(OVERLAY, e)) return;
  const keyEl = byId<HTMLInputElement>('dynApiKeyInput');
  if (keyEl && !keyEl.value) keyEl.value = storedKey();
}

function missingKeyHtml(model: string): string {
  return '<span style="color:#ef4444; font-weight:bold; font-size:13px;">[INFERENCE ERROR] ❌ Error de Autenticación:</span>\n' +
    'No se proporcionó una clave API para el modelo \'' + esc(model) + '\'.\n\n' +
    '<span style="color:#76B900; font-weight:bold;">👉 Por favor, introduce tu API Key (sk-... o Token de DeepSeek, OpenRouter, Groq, NVIDIA NIM u OpenAI) en la barra "MODEL API KEY" arriba y vuelve a pulsar \'⚡ Iniciar Inferencia\'.</span>';
}

async function runInference(): Promise<void> {
  const out = byId('dynStreamOutput');
  const mdOut = byId('dynRawMarkdownText');
  const keyEl = byId<HTMLInputElement>('dynApiKeyInput');
  const model = byId<HTMLSelectElement>('dynModelSelect')?.value || 'deepseek-ai/DeepSeek-R1';
  const prompt = byId<HTMLTextAreaElement>('dynPromptInput')?.value.trim() || 'Explicar arquitectura Dynamo';
  const apiKey = keyEl?.value.trim() || storedKey();

  if (keyEl && !keyEl.value && apiKey) keyEl.value = apiKey;

  // La clave vacía frena la ejecución antes de cualquier petición.
  if (!apiKey) {
    if (out) out.innerHTML = missingKeyHtml(model);
    if (keyEl) {
      keyEl.focus();
      keyEl.style.boxShadow = '0 0 14px #ef4444';
      setTimeout(() => { keyEl.style.boxShadow = 'none'; }, 3000);
    }
    return;
  }

  if (out) {
    out.innerHTML = '<span style="color:#76B900;">⚡ [DYNAMO-RUST] Autorizado con Bearer Token (****' + esc(apiKey.slice(-4)) + '). Enrutando prompt al clúster de inferencia...</span>\n';
  }

  try {
    const res = await fetch('/api/route_prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, prompt, api_key: apiKey }),
    });
    const data = (await res.json()) as DynamoResponse;

    if (!res.ok || data.status === 'error') {
      const errMsg = data.error ? data.error : 'Error HTTP ' + res.status;
      if (out) {
        out.innerHTML = '<span style="color:#ef4444; font-weight:bold;">' + esc(errMsg) + '</span>\n' +
          esc(data.message || 'Por favor, verifica que tu clave API sea válida.');
      }
      return;
    }

    const hitText = data.kv_cache_hit ? '✓ CACHE HIT (Prefijo en VRAM reusado)' : '⚠ CACHE MISS (Nuevo bloque asignado)';
    if (out) {
      out.innerHTML = '[KV-ROUTER] ' + hitText + ' | Latencia Prefill: ' + esc(data.latency_ms) + ' ms\n' +
        '[DISAGG-ENGINE] Prefill completado ➜ NVLink ➜ Decode Cluster (' + esc(data.throughput_tok_s) + ' tok/s)\n\n' +
        '[INFERENCE STREAM: ' + esc(model) + ' | Auth: Bearer ' + esc(data.auth_key_masked) + ']\n\n' +
        esc(data.content) + '\n\n' +
        '✓ Inferencia real finalizada exitosamente por Dynamo Rust Core (' + esc(data.tokens_generated) + ' tokens).';
    }
    currentMarkdown = data.markdown || '';
    if (mdOut) mdOut.textContent = currentMarkdown;
  } catch (err) {
    if (out) {
      const detail = err instanceof Error ? err.message : '';
      out.innerHTML = '<span style="color:#ef4444;">[NETWORK ERROR] Error de conexión con el endpoint de inferencia: ' + esc(detail) + '</span>';
    }
  }
}

export function initDynamoTool(): void {
  window.openDynamoToolWindow = openWindow;
  window.closeDynamoToolWindow = (e) => closeOverlay(OVERLAY, e);
  window.switchDynamoTab = showTab;
  window.copyDynamoMarkdown = () => {
    if (!currentMarkdown) {
      alert('Ejecuta primero la inferencia para generar el Markdown');
      return;
    }
    void copyText(currentMarkdown, '✓ ¡Markdown del Prompt copiado! Listo para usar en el editor.');
  };
  window.runDynamoInference = runInference;

  whenReady(() => {
    const btn = byId('slot-2-1');
    if (btn) btn.onclick = (ev) => window.openDynamoToolWindow(ev);
    const keyEl = byId<HTMLInputElement>('dynApiKeyInput');
    if (keyEl && !keyEl.value) keyEl.value = storedKey();
  });
}
