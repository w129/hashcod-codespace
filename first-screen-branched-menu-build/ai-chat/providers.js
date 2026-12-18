// Las 10 IA del chat (las de la barra lateral de la página de comienzo, SideNav.jsx; logos en components/ai-orbit/). Colores sacados de sus logos originales;
// «on» es el color del texto sobre el color de la marca. keyUrl: dónde crea cada quien su clave. Los modelos son solo los de partida:
// con la clave se piden los reales al proveedor (relevo /api/ai-chat/models).
export const AI_PROVIDERS = [
  { id: 'claude', name: 'Claude', by: 'Anthropic', color: '#D97757', on: '#fff', keyName: 'clave de API de Anthropic', keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-…', tools: true, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  { id: 'chatgpt', name: 'ChatGPT', by: 'OpenAI', color: '#10A37F', on: '#fff', keyName: 'clave de API de OpenAI', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…', tools: true, models: ['gpt-5', 'gpt-5-mini', 'gpt-4.1'] },
  { id: 'gemini', name: 'Gemini', by: 'Google', color: '#3186FF', on: '#fff', gradient: 'linear-gradient(135deg,#3186FF 0%,#08B962 40%,#FABC12 70%,#F94543 100%)', keyName: 'clave de Google AI Studio', keyUrl: 'https://aistudio.google.com/app/apikey', keyHint: 'AIza…', tools: true, models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
  { id: 'mistral', name: 'Mistral', by: 'Mistral AI', color: '#FA500F', on: '#fff', gradient: 'linear-gradient(135deg,#FFAF00,#FF8205 45%,#FA500F 75%,#E10500)', keyName: 'clave de La Plateforme', keyUrl: 'https://console.mistral.ai/api-keys', keyHint: '', tools: true, models: ['mistral-large-latest', 'mistral-medium-latest', 'codestral-latest'] },
  { id: 'deepseek', name: 'DeepSeek', by: 'DeepSeek', color: '#4D6BFE', on: '#fff', keyName: 'clave de API de DeepSeek', keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-…', tools: true, models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'grok', name: 'Grok', by: 'xAI', color: '#111111', on: '#fff', keyName: 'clave de API de xAI', keyUrl: 'https://console.x.ai', keyHint: 'xai-…', tools: true, models: ['grok-4', 'grok-3-mini'] },
  { id: 'meta', name: 'Meta AI', by: 'Meta · Llama API', color: '#0867DF', on: '#fff', gradient: 'linear-gradient(135deg,#0082FB,#0867DF)', keyName: 'clave de la Llama API', keyUrl: 'https://llama.developer.meta.com/', keyHint: 'LLM|…', tools: true, models: ['Llama-4-Maverick-17B-128E-Instruct-FP8', 'Llama-3.3-70B-Instruct'] },
  { id: 'perplexity', name: 'Perplexity', by: 'Perplexity AI', color: '#1A9FB3', on: '#fff', keyName: 'clave de API de Perplexity', keyUrl: 'https://www.perplexity.ai/account/api/keys', keyHint: 'pplx-…', tools: false, models: ['sonar', 'sonar-pro', 'sonar-reasoning-pro'] },
  { id: 'qwen', name: 'Qwen', by: 'Alibaba Cloud', color: '#082DFF', on: '#fff', keyName: 'clave de Model Studio (DashScope)', keyUrl: 'https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key', keyHint: 'sk-…', tools: true, models: ['qwen-max', 'qwen-plus', 'qwen-turbo'] },
  { id: 'copilot', name: 'Copilot', by: 'GitHub Models', color: '#E0457B', on: '#fff', gradient: 'linear-gradient(135deg,#FFD400,#FFB152 30%,#F8ADFA 65%,#F2598A)', keyName: 'token de GitHub con permiso «Models»', keyUrl: 'https://github.com/settings/personal-access-tokens/new', keyHint: 'github_pat_…', tools: true, models: ['openai/gpt-4.1', 'openai/gpt-4.1-mini', 'meta/Llama-4-Maverick-17B-128E-Instruct-FP8'] },
];
export const AI_BY_ID = Object.fromEntries(AI_PROVIDERS.map(p => [p.id, p]));
export const logoUrl = id => `/components/ai-orbit/${id}.svg`;

// Ventana de contexto aproximada por modelo (para el medidor); sin dato, 128 000 tokens.
const LIMITS = [
  [/^claude/i, 200000], [/^gpt-5/i, 400000], [/gpt-4\.1/i, 1047576], [/^o[134]/i, 200000], [/gpt-4o/i, 128000], [/^gemini/i, 1048576],
  [/^grok-4/i, 256000], [/^grok/i, 131072], [/^deepseek/i, 128000], [/llama-4/i, 1000000], [/qwen-turbo/i, 1000000], [/qwen-plus/i, 131072],
  [/qwen-max/i, 32768], [/^sonar/i, 128000], [/mistral|codestral|magistral|devstral/i, 128000],
];
export const contextLimit = model => (LIMITS.find(([re]) => re.test(model || '')) || [null, 128000])[1];
