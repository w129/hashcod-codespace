// App state and actions of the PI-style workspace (the data layer behind PI-Desktop's renderer look).
// Engine, storage and relay are the platform's own: center-empty-state-build/pi-engine.js (virtual projects, tools, plan, sub-agents),
// pi-store.js (projects and sessions in the user's IndexedDB) and /api/pi-agent/* (one model turn per request with the user's own key).
// UI components only read `useApp(selector)` and call `actions.*` — see CONTRACT.md.
import { create } from 'zustand';
import { LIMITS, Workspace, cleanPath, runAgent, titleOf } from '../../center-empty-state-build/pi-engine';
import { deleteProject, deleteSession, listProjects, listSessions, newProject, newSession, saveProject, saveSession } from '../../center-empty-state-build/pi-store';

export const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'], hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'], hint: 'sk-…' },
  openrouter: { label: 'OpenRouter', model: 'anthropic/claude-sonnet-5-5', models: ['anthropic/claude-sonnet-5-5', 'openai/gpt-4o', 'google/gemini-2.0-flash-001', 'deepseek/deepseek-chat'], hint: 'sk-or-…' },
};
/** Approximate context windows (tokens) used only for the «Context N %» ring. */
export const CONTEXT_WINDOWS = { 'claude-sonnet-5-5': 200000, 'claude-opus-5-5': 200000, 'claude-haiku-5-5': 200000, 'gpt-4o': 128000, 'gpt-4o-mini': 128000, 'gpt-4.1': 1000000 };
export const contextWindowOf = model => CONTEXT_WINDOWS[model] || (/gemini/.test(model || '') ? 1000000 : 128000);

async function api(path, options = {}) {
  const response = await fetch('/api/pi-agent/' + path, {
    credentials: 'same-origin', cache: 'no-store', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la solicitud.'), { code: data.code, status: response.status });
  return data;
}

export const useApp = create(() => ({
  ready: false,
  page: 'chat',                       // 'chat' | 'settings'
  settingsTab: 'models',
  sidebarCollapsed: false,
  workPanelOpen: true,
  workPanelTab: 'files',              // 'files' | 'plan'
  searchOpen: false,
  projects: [],                       // [{id, name, pinned, collapsed, files{path: text}, createdAt, updatedAt}]
  sessions: [],                       // every session of every project: [{id, projectId|null, title, messages[], plan[], usage{input,output}, lastInput, pinned, model, files?{} (temporary sessions), createdAt, updatedAt}]
  activeProjectId: null,
  activeSessionId: null,
  key: { loaded: false, configured: false, provider: 'anthropic', model: PROVIDERS.anthropic.model },
  mode: 'agent',                      // 'agent' | 'plan'
  permission: 'auto',                 // 'auto' | 'ask'
  running: null,                      // session id that is running
  live: [],                           // in-progress display items of the running turn: {kind:'text'|'tool', ...}
  pendingPermission: null,            // {call, resolve} while «ask» mode waits for the user
  planApproval: null,                 // session id whose plan awaits approval (plan mode finished)
  error: null,                        // {code, message}
  notice: '',
  openFile: null,                     // path shown in the Files tab viewer
  toasts: [],
}));

const get = useApp.getState, set = useApp.setState;
let controller = null;
const timings = new Map();            // tool call id -> ms

/* ---------- helpers ---------- */
export const activeSession = (state = get()) => state.sessions.find(s => s.id === state.activeSessionId) || null;
export const activeProject = (state = get()) => state.projects.find(p => p.id === state.activeProjectId) || null;
/** Files of the active conversation: the project's, or the session's own scratch space for temporary sessions. */
export function filesOf(state = get()) { const s = activeSession(state), p = s?.projectId ? state.projects.find(x => x.id === s.projectId) : null; return (p ? p.files : s?.files) || {}; }
export const workspaceOf = state => new Workspace(filesOf(state));
export const sessionsOf = (state, projectId) => state.sessions.filter(s => s.projectId === projectId).sort((a, b) => b.updatedAt - a.updatedAt);
export function toast(text, variant = 'info') { const id = Math.random().toString(36).slice(2); set(s => ({ toasts: [...s.toasts, { id, text, variant }] })); setTimeout(() => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 4500); }
const patchSession = async (id, patch) => {
  const current = get().sessions.find(s => s.id === id); if (!current) return null;
  const next = await saveSession({ ...current, ...patch });
  set(s => ({ sessions: s.sessions.map(x => (x.id === id ? next : x)) }));
  return next;
};
const patchProject = async (id, patch) => {
  const current = get().projects.find(p => p.id === id); if (!current) return null;
  const next = await saveProject({ ...current, ...patch });
  set(s => ({ projects: s.projects.map(x => (x.id === id ? next : x)) }));
  return next;
};
const writeFiles = async (files, sessionId) => {
  const s = get().sessions.find(x => x.id === sessionId); if (!s) return;
  if (s.projectId) await patchProject(s.projectId, { files }); else await patchSession(s.id, { files });
};

/* ---------- boot ---------- */
export async function boot() {
  api('status').then(data => set({ key: { loaded: true, configured: !!data.configured, provider: data.provider || 'anthropic', model: data.model || PROVIDERS.anthropic.model } })).catch(() => set(s => ({ key: { ...s.key, loaded: true } })));
  let projects = await listProjects();
  if (!projects.length) projects = [await saveProject({ ...newProject('Mi primer proyecto'), pinned: true })];
  const all = [];
  for (const p of projects) all.push(...await listSessions(p.id));
  // temporary sessions (no project) live in the same store with projectId === null
  all.push(...await listSessions(null));
  let first = projects[0];
  let session = all.filter(s => s.projectId === first.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!session) { session = await saveSession(newSession(first.id)); all.push(session); }
  set({ ready: true, projects, sessions: all, activeProjectId: first.id, activeSessionId: session.id });
}

/* ---------- navigation ---------- */
export const actions = {
  toggleSidebar: () => set(s => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  toggleWorkPanel: () => set(s => ({ workPanelOpen: !s.workPanelOpen })),
  setWorkPanelTab: tab => set({ workPanelTab: tab, workPanelOpen: true }),
  setPage: page => set({ page }),
  setSettingsTab: tab => set({ settingsTab: tab, page: 'settings' }),
  setSearchOpen: open => set({ searchOpen: open }),
  dismissError: () => set({ error: null }),
  setNotice: text => set({ notice: text }),
  setMode: mode => set({ mode }),
  setPermission: permission => set({ permission }),
  selectSession: id => { const s = get().sessions.find(x => x.id === id); if (s) set({ activeSessionId: id, activeProjectId: s.projectId || get().activeProjectId, live: [], openFile: null, page: 'chat' }); },
  selectProject: id => { const p = get().projects.find(x => x.id === id); if (!p) return; const list = sessionsOf(get(), id); set({ activeProjectId: id }); if (list[0]) actions.selectSession(list[0].id); else actions.createSession({ projectId: id }); },

  /* ---------- projects & sessions ---------- */
  async createProject(name) { const p = await saveProject(newProject(name || 'Proyecto nuevo')); set(s => ({ projects: [p, ...s.projects] })); await actions.createSession({ projectId: p.id }); return p; },
  renameProject: (id, name) => patchProject(id, { name: String(name).trim().slice(0, 60) || 'Proyecto' }),
  toggleProjectPin: id => patchProject(id, { pinned: !get().projects.find(p => p.id === id)?.pinned }),
  setProjectCollapsed: (id, collapsed) => patchProject(id, { collapsed }),
  async removeProject(id) {
    await deleteProject(id);
    const remaining = get().projects.filter(p => p.id !== id);
    set(s => ({ projects: remaining, sessions: s.sessions.filter(x => x.projectId !== id) }));
    if (get().activeProjectId === id) { if (remaining[0]) actions.selectProject(remaining[0].id); else { const p = await saveProject({ ...newProject('Mi primer proyecto'), pinned: true }); set({ projects: [p] }); await actions.createSession({ projectId: p.id }); } }
  },
  async createSession({ projectId = get().activeProjectId } = {}) {
    const s = await saveSession({ ...newSession(projectId || null, get().key.model), files: projectId ? undefined : {} });
    set(state => ({ sessions: [s, ...state.sessions], activeSessionId: s.id, activeProjectId: projectId || state.activeProjectId, live: [], openFile: null, page: 'chat' }));
    return s;
  },
  renameSession: (id, title) => patchSession(id, { title: String(title).trim().slice(0, 80) || 'Sesión nueva' }),
  toggleSessionPin: id => patchSession(id, { pinned: !get().sessions.find(s => s.id === id)?.pinned }),
  async removeSession(id) {
    await deleteSession(id);
    const was = get().activeSessionId === id, pid = get().sessions.find(s => s.id === id)?.projectId;
    set(s => ({ sessions: s.sessions.filter(x => x.id !== id) }));
    if (was) { const next = sessionsOf(get(), pid)[0]; if (next) actions.selectSession(next.id); else await actions.createSession({ projectId: pid }); }
  },

  /* ---------- model key ---------- */
  async saveKey({ provider, model, apiKey }) {
    const data = await api('key', { method: 'POST', body: JSON.stringify({ provider, model: model.trim(), apiKey: apiKey.trim(), consent: true }) });
    set({ key: { loaded: true, configured: true, provider: data.provider, model: data.model }, error: null });
    toast('Clave validada y guardada de forma segura por 30 minutos.', 'success');
  },
  async forgetKey() { try { await api('key', { method: 'DELETE' }); } catch { /* ignore */ } set(s => ({ key: { ...s.key, configured: false } })); },
  setModel: model => { set(s => ({ key: { ...s.key, model } })); const s = activeSession(); if (s) patchSession(s.id, { model }); },

  /* ---------- the agent turn ---------- */
  stop: () => controller?.abort(),
  resolvePermission(allow) { const p = get().pendingPermission; if (p) { set({ pendingPermission: null }); p.resolve(allow); } },
  async send(text, { approvedPlan = false } = {}) {
    const state = get(), session = activeSession(state), prompt = String(text || '').trim();
    if (!prompt || state.running || !session) return;
    if (!state.key.configured) { set({ error: { code: 'MODEL_NOT_CONFIGURED', message: 'Conecta tu clave de API para empezar.' }, page: 'settings', settingsTab: 'models' }); return; }
    const project = state.projects.find(p => p.id === session.projectId);
    const ws = workspaceOf(state);
    const history = session.messages, t0 = Date.now();
    controller = new AbortController();
    timings.clear();
    set({ running: session.id, live: [{ kind: 'user', text: prompt }], error: null, notice: '', planApproval: null });
    let plan = session.plan, usage = { ...session.usage }, lastInput = session.lastInput || 0;
    const started = new Map();
    const onEvent = e => {
      if (e.type === 'text') set(s => ({ live: [...s.live, { kind: 'text', text: e.text, depth: e.depth }] }));
      else if (e.type === 'tool') { started.set(e.call.id, Date.now()); set(s => ({ live: [...s.live, { kind: 'tool', call: e.call, depth: e.depth }] })); }
      else if (e.type === 'result') { timings.set(e.call.id, Date.now() - (started.get(e.call.id) || Date.now())); set(s => ({ live: s.live.map(i => (i.kind === 'tool' && i.call.id === e.call.id ? { ...i, result: e.result } : i)) })); }
      else if (e.type === 'plan') { plan = e.items; patchSessionLocal(session.id, { plan }); }
      else if (e.type === 'usage' && !e.depth) { usage = { input: usage.input + (e.usage.input || 0), output: usage.output + (e.usage.output || 0) }; lastInput = e.usage.input || lastInput; }
    };
    const relay = async ({ system, messages, tools }) => api('chat', { method: 'POST', signal: controller.signal, body: JSON.stringify({ system, messages, tools, model: get().key.model || undefined, maxTokens: 4096 }) });
    const confirm = get().permission === 'ask' ? call => new Promise(resolve => set({ pendingPermission: { call, resolve } })) : null;
    try {
      const out = await runAgent({ send: relay, project: project?.name || 'Sesión temporal', ws, history, userText: prompt, plan, setPlan: () => {}, signal: controller.signal, onEvent, planMode: get().mode === 'plan', confirm });
      const t1 = Date.now();
      const messages = [...history, ...out.messages.map((m, i) => (m.role === 'assistant' && i === out.messages.findIndex(x => x.role === 'assistant') ? { ...m, turn: { startedAt: t0, endedAt: t1 } } : m.role === 'tool' ? { ...m, results: m.results.map(r => ({ ...r, ms: timings.get(r.id) })) } : m))];
      await patchSession(session.id, { messages, plan, usage, lastInput, model: get().key.model, title: history.length ? session.title : titleOf(prompt) });
      if (ws.touched.size) await writeFiles(ws.toObject(), session.id);
      if (get().mode === 'plan' && plan.length) set({ planApproval: session.id });
      if (out.stopped === 'steps') set({ notice: `Se alcanzó el límite de ${LIMITS.steps} pasos. Escribe «continúa» para seguir.` });
      else if (out.stopped === 'length') set({ notice: 'La respuesta se cortó por el límite de longitud. Pide «continúa».' });
    } catch (failure) {
      if (failure.name === 'AbortError') set({ notice: 'Detenido.' });
      else {
        set({ error: { code: failure.code || 'ERROR', message: failure.message || 'No se pudo completar el turno.' } });
        if (failure.code === 'no_key' || failure.code === 'key_rejected') set(s => ({ key: { ...s.key, configured: false } }));
      }
      if (ws.touched.size) await writeFiles(ws.toObject(), session.id);          // keep what the agent already did to the files
      await patchSession(session.id, { plan, usage, lastInput }).catch(() => {});
    } finally { set({ running: null, live: [], pendingPermission: null }); controller = null; }
  },
  /** Plan mode finished: approve (switch to agent mode and run it) or keep planning. */
  async approvePlan() { set({ mode: 'agent', planApproval: null }); await actions.send('Plan aprobado: ejecútalo ahora.', { approvedPlan: true }); },
  dismissPlanApproval: () => set({ planApproval: null }),
  retryLast() { const s = activeSession(); const last = [...(s?.messages || [])].reverse().find(m => m.role === 'user'); if (last) actions.send(last.content); },

  /* ---------- files of the active conversation ---------- */
  setOpenFile: path => set({ openFile: path, workPanelOpen: true, workPanelTab: 'files' }),
  async saveFile(path, content) { const ws = workspaceOf(); const p = ws.write(path, content); await writeFiles(ws.toObject(), get().activeSessionId); return p; },
  async createFile(path) { const p = cleanPath(path); if (!p) throw new Error('Nombre de archivo no válido (p. ej. docs/notas.md).'); const ws = workspaceOf(); ws.write(p, ws.read(p) ?? ''); await writeFiles(ws.toObject(), get().activeSessionId); actions.setOpenFile(p); return p; },
  async deleteFile(path) { const ws = workspaceOf(); ws.remove(path); await writeFiles(ws.toObject(), get().activeSessionId); if (get().openFile === path) set({ openFile: null }); },
  async importFiles(entries) { const ws = workspaceOf(); let added = 0; for (const { path, text } of entries) { try { ws.write(path, text); added += 1; } catch (failure) { toast(failure.message, 'error'); } } if (added) await writeFiles(ws.toObject(), get().activeSessionId); return added; },
};

function patchSessionLocal(id, patch) { set(s => ({ sessions: s.sessions.map(x => (x.id === id ? { ...x, ...patch } : x)) })); }
