import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import OpenFilmIcon from './OpenFilmIcon';
import * as storage from './openfilm/storage';
import { parseFilm, filmRoughDuration, STAGE_WIDTH, STAGE_HEIGHT } from './openfilm/filmModel';
import { makeTools } from './openfilm/tools';
import { makeAgent } from './openfilm/agent';
import './tokenization.css';
import './openfilm-tool.css';

// OpenFilm Studio: a client-side, independent re-implementation of the file format and editing
// model from github.com/openfilm/openfilm (an AI video tool whose real CLI needs Node, ffmpeg and
// a headless browser — none of which this platform runs server-side; see openfilm/README inside
// this folder... no README here: see the commit message / PR description for the full comparison).
// Everything here is genuine: projects, files and uploaded media live in this browser's IndexedDB
// (openfilm/storage.js); the Stage really renders each page clip's frame(t) and seeks real
// <video>/<audio> elements to the same timeline, exactly as OpenFilm's own spec describes. The one
// thing this tool does NOT do is export a video file — that needs ffmpeg and a headless browser
// (the real `openfilm render`), which has no equivalent running safely inside this browser tab.
const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5'], hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o', models: ['gpt-4o', 'gpt-4o-mini'], hint: 'sk-…' },
  openrouter: { label: 'OpenRouter (cientos de modelos)', model: 'anthropic/claude-sonnet-5-5', models: ['anthropic/claude-sonnet-5-5', 'openai/gpt-4o'], hint: 'sk-or-…' },
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function fmtTime(seconds) {
  const s = Math.max(0, seconds || 0);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

export default function OpenFilmTool({ onClose }) {
  const reduce = useReducedMotion();
  const alive = useRef(true);

  const [projects, setProjects] = useState(null); // null = loading
  const [project, setProject] = useState(null);
  const [newName, setNewName] = useState('');

  const [files, setFiles] = useState([]);
  const [activeFile, setActiveFile] = useState('film.html');
  const [fileText, setFileText] = useState('');
  const [filmHtml, setFilmHtml] = useState('');
  const [savedNote, setSavedNote] = useState('');

  const [sideTab, setSideTab] = useState('files');
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [durations, setDurations] = useState({});
  const [assetUrls, setAssetUrls] = useState({});
  const [pageSources, setPageSources] = useState({});
  const [scale, setScale] = useState(0.2);

  const [aiReady, setAiReady] = useState(null);
  const [aiInfo, setAiInfo] = useState(null);
  const [key, setKey] = useState({ provider: 'anthropic', model: PROVIDERS.anthropic.model, apiKey: '', consent: false });
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatus, setChatStatus] = useState('');
  const agentRef = useRef(null);

  const stageRef = useRef(null);
  const iframeRefs = useRef({});
  const mediaRefs = useRef({});

  useEffect(() => {
    alive.current = true;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { alive.current = false; document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  // ---- projects ----

  useEffect(() => { storage.listProjects().then(list => alive.current && setProjects(list)).catch(() => alive.current && setProjects([])); }, []);

  async function createProject() {
    const created = await storage.createProject(newName.trim() || 'Mi película');
    setNewName('');
    setProjects(await storage.listProjects());
    openProject(created);
  }

  async function openProject(p) {
    setProject(p);
    setActiveFile('film.html');
    setMessages([]);
    agentRef.current = null;
    const list = await storage.listFiles(p.id);
    if (!alive.current) return;
    setFiles(list);
    const film = (await storage.readFile(p.id, 'film.html')) || '';
    setFilmHtml(film);
    setFileText(film);
    setT(0);
    setPlaying(false);
  }

  async function refreshFiles() {
    if (!project) return;
    const list = await storage.listFiles(project.id);
    if (!alive.current) return;
    setFiles(list);
    if (activeFile === 'film.html') { const film = await storage.readFile(project.id, 'film.html'); setFilmHtml(film || ''); }
  }

  async function deleteProjectAndRefresh(id) {
    if (!window.confirm('¿Borrar esta película y todos sus archivos?')) return;
    await storage.deleteProject(id);
    setProjects(await storage.listProjects());
    if (project?.id === id) setProject(null);
  }

  // ---- file editing ----

  async function openFile(path) {
    setActiveFile(path);
    const text = await storage.readFile(project.id, path);
    setFileText(text ?? '');
  }

  async function saveFile() {
    await storage.writeFile(project.id, activeFile, fileText);
    await storage.touchProject(project.id);
    if (activeFile === 'film.html') setFilmHtml(fileText);
    await refreshFiles();
    setSavedNote('Guardado.');
    window.setTimeout(() => alive.current && setSavedNote(''), 1500);
  }

  async function newPage() {
    const name = window.prompt('Nombre del archivo de la página (ej. escena2.html):', 'escena2.html');
    if (!name) return;
    const path = name.endsWith('.html') ? name : `${name}.html`;
    await storage.writeFile(project.id, path, `<script type="module">\nwindow.film = {\n  frame(t) {\n    // dibujá el cuadro completo en t segundos\n  },\n  duration: 4,\n};\n</script>\n`);
    await refreshFiles();
    openFile(path);
  }

  async function uploadAssets(fileList) {
    for (const f of Array.from(fileList || [])) {
      await storage.putAsset(project.id, `assets/${f.name}`, f);
    }
    await refreshFiles();
  }

  // ---- preview model ----

  const parsed = useMemo(() => parseFilm(filmHtml), [filmHtml]);
  const roughDuration = useMemo(() => filmRoughDuration(parsed.tracks), [parsed]);
  const duration = useMemo(() => {
    let end = roughDuration;
    parsed.tracks.forEach(track => track.clips.forEach(clip => {
      const real = durations[clip.id];
      if (real != null) end = Math.max(end, clip.at + real / (clip.speed || 1));
    }));
    return end;
  }, [parsed, roughDuration, durations]);

  // Resolve uploaded-asset blob URLs and page file sources referenced by the current film.html.
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    (async () => {
      const nextAssets = {};
      const nextPages = {};
      for (const track of parsed.tracks) {
        for (const clip of track.clips) {
          if ((clip.kind === 'video' || clip.kind === 'audio' || clip.kind === 'image') && clip.src && !assetUrls[clip.src]) {
            const blob = await storage.readAsset(project.id, clip.src);
            if (blob) nextAssets[clip.src] = URL.createObjectURL(blob);
          }
          if (clip.kind === 'page' && clip.src && pageSources[clip.src] === undefined) {
            nextPages[clip.src] = (await storage.readFile(project.id, clip.src)) ?? '';
          }
        }
      }
      if (cancelled || (!Object.keys(nextAssets).length && !Object.keys(nextPages).length)) return;
      setAssetUrls(current => ({ ...current, ...nextAssets }));
      setPageSources(current => ({ ...current, ...nextPages }));
    })();
    return () => { cancelled = true; };
  }, [parsed, project]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { Object.values(assetUrls).forEach(u => URL.revokeObjectURL(u)); }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- stage scaling ----

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => { const w = entries[0]?.contentRect?.width; if (w) setScale(w / STAGE_WIDTH); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [project]);

  // ---- playback clock ----

  useEffect(() => {
    if (!playing) return undefined;
    let raf; let last = performance.now();
    const tick = now => {
      const dt = (now - last) / 1000; last = now;
      setT(current => { const next = current + dt; if (next >= duration) { setPlaying(false); return duration; } return next; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration]);

  // Drive every active clip to the current t: pages via frame(t), media via currentTime.
  useEffect(() => {
    parsed.tracks.forEach(track => track.clips.forEach(clip => {
      const local = t - clip.at;
      const active = local >= 0 && local < (durations[clip.id] ?? 4) / (clip.speed || 1) + 0.001;
      if (clip.kind === 'page') {
        const frame = iframeRefs.current[clip.id]?.contentWindow?.film;
        if (active && typeof frame?.frame === 'function') { try { frame.frame(Math.max(0, local) * (clip.speed || 1)); } catch { /* page's own draw error */ } }
        return;
      }
      const el = mediaRefs.current[clip.id];
      if (!el) return;
      if (!active) { if (!el.paused) el.pause(); return; }
      const target = clip.trimStart + Math.max(0, local) * (clip.speed || 1);
      if (Math.abs(el.currentTime - target) > 0.12) el.currentTime = target;
      el.volume = Math.min(1, Math.max(0, clip.volume ?? 1));
      if (playing && el.paused) el.play().catch(() => {});
      if (!playing && !el.paused) el.pause();
    }));
  }, [t, parsed, durations, playing]);

  function onPageLoad(clip) {
    const win = iframeRefs.current[clip.id]?.contentWindow;
    const d = win?.film?.duration;
    if (typeof d === 'number' && d > 0) setDurations(current => ({ ...current, [clip.id]: d }));
  }
  function onMediaMeta(clip, el) {
    const span = clip.trimEnd != null ? clip.trimEnd - clip.trimStart : el.duration - clip.trimStart;
    if (span > 0) setDurations(current => ({ ...current, [clip.id]: span }));
  }

  // ---- AI chat ----

  useEffect(() => { if (project) api('/api/pi-agent/status').then(({ data }) => { if (alive.current) { setAiReady(!!data.configured); setAiInfo(data); } }); }, [project]);

  async function saveKey() {
    setKeyBusy(true); setKeyError('');
    const { data } = await api('/api/pi-agent/key', { method: 'POST', body: JSON.stringify({ provider: key.provider, model: key.model.trim(), apiKey: key.apiKey.trim(), consent: true }) });
    if (!alive.current) return;
    setKeyBusy(false);
    if (data.ok) { setKey(current => ({ ...current, apiKey: '', consent: false })); setAiReady(true); setAiInfo(data); }
    else setKeyError(data.error || 'No se pudo validar la clave.');
  }

  function ensureAgent() {
    if (agentRef.current) return agentRef.current;
    const tools = makeTools(project.id, { onFilesChanged: refreshFiles });
    const agent = makeAgent({
      tools,
      onStatus: status => setChatStatus(status || ''),
      onToolCall: call => setMessages(current => [...current, { role: 'tool', text: `→ ${call.name}(${JSON.stringify(call.input).slice(0, 140)})` }]),
      onToolResult: (call, result) => setMessages(current => [...current, { role: result.isError ? 'tool-error' : 'tool-result', text: result.content.slice(0, 400) }]),
    });
    agentRef.current = agent;
    return agent;
  }

  async function sendChat() {
    const text = draft.trim();
    if (!text || chatBusy) return;
    setDraft('');
    setMessages(current => [...current, { role: 'user', text }]);
    setChatBusy(true);
    try {
      const agent = ensureAgent();
      const turn = await agent.send(text);
      if (turn.text) setMessages(current => [...current, { role: 'assistant', text: turn.text }]);
    } catch (e) {
      setMessages(current => [...current, { role: 'error', text: e.message || 'Error.' }]);
    } finally {
      if (alive.current) { setChatBusy(false); setChatStatus(''); await refreshFiles(); const film = await storage.readFile(project.id, 'film.html'); if (alive.current) setFilmHtml(film || ''); }
    }
  }

  // ---- render ----

  const shell = <motion.section className="htk-shell htk-shell--wide ofm" role="dialog" aria-modal="true" aria-labelledby="ofm-title"
    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
    <header className="htk-header">
      <div className="htk-title-group"><span className="htk-mark"><OpenFilmIcon /></span>
        <div><span className="htk-eyebrow">Hashcod · OpenFilm Studio</span><h2 id="ofm-title">{project ? project.name : 'Tus películas'}</h2></div></div>
      <div className="ofm-header-actions">
        {project && <button type="button" className="htk-button" onClick={() => setProject(null)}>← Películas</button>}
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </div>
    </header>

    {!project && <div className="ofm-projects htk-scroll">
      <div className="ofm-new-row">
        <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nombre de la nueva película" maxLength={80} onKeyDown={e => e.key === 'Enter' && createProject()} />
        <button type="button" className="htk-button htk-button--accent" onClick={createProject}>Nueva película</button>
      </div>
      {projects === null && <p className="htk-muted">Cargando…</p>}
      {projects?.length === 0 && <p className="htk-empty">Todavía no creaste ninguna película.</p>}
      <ul className="ofm-project-list">
        {projects?.map(p => <li key={p.id} className="ofm-project-row">
          <button type="button" className="ofm-project-open" onClick={() => openProject(p)}>
            <strong>{p.name}</strong><span className="htk-muted">Editado {new Date(p.updatedAt).toLocaleString()}</span>
          </button>
          <button type="button" className="htk-icon-button" aria-label="Borrar" onClick={() => deleteProjectAndRefresh(p.id)}>×</button>
        </li>)}
      </ul>
    </div>}

    {project && <div className="ofm-editor">
      <aside className="ofm-side">
        <div className="ofm-side-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={sideTab === 'files'} className={sideTab === 'files' ? 'ofm-tab ofm-tab--active' : 'ofm-tab'} onClick={() => setSideTab('files')}>Archivos</button>
          <button type="button" role="tab" aria-selected={sideTab === 'chat'} className={sideTab === 'chat' ? 'ofm-tab ofm-tab--active' : 'ofm-tab'} onClick={() => setSideTab('chat')}>Agente IA</button>
        </div>

        {sideTab === 'files' && <div className="ofm-side-body">
          <ul className="ofm-file-list">
            {files.map(f => <li key={f.path}>
              <button type="button" className={activeFile === f.path ? 'ofm-file ofm-file--active' : 'ofm-file'} onClick={() => f.kind === 'text' && openFile(f.path)} disabled={f.kind !== 'text'}>
                {f.kind === 'asset' ? '🎞 ' : '📄 '}{f.path}
              </button>
            </li>)}
          </ul>
          <div className="ofm-side-actions">
            <button type="button" className="htk-button" onClick={newPage}>+ Página</button>
            <label className="htk-button ofm-upload-label">+ Subir media
              <input type="file" accept="video/*,audio/*,image/*" multiple hidden onChange={e => uploadAssets(e.target.files)} />
            </label>
          </div>
          <textarea className="ofm-code" spellCheck={false} value={fileText} onChange={e => setFileText(e.target.value)} />
          <div className="ofm-side-actions">
            <button type="button" className="htk-button htk-button--accent" onClick={saveFile}>Guardar {activeFile}</button>
            {savedNote && <span className="htk-notice" role="status">{savedNote}</span>}
          </div>
        </div>}

        {sideTab === 'chat' && <div className="ofm-side-body ofm-chat">
          {aiReady === false && <div className="ofm-key-form">
            <p className="htk-muted">Conectá tu propia clave de API (misma clave compartida con el Cuaderno/Diagramas) para que el agente escriba la película por vos.</p>
            <label className="ofm-field">Proveedor<select value={key.provider} onChange={e => setKey({ ...key, provider: e.target.value, model: PROVIDERS[e.target.value].model })}>
              {Object.entries(PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}</select></label>
            <label className="ofm-field">Modelo<input list="ofm-models" value={key.model} maxLength={100} onChange={e => setKey({ ...key, model: e.target.value })} />
              <datalist id="ofm-models">{PROVIDERS[key.provider].models.map(m => <option key={m} value={m} />)}</datalist></label>
            <label className="ofm-field">Clave de API<input type="password" autoComplete="off" spellCheck={false} maxLength={400} placeholder={PROVIDERS[key.provider].hint} value={key.apiKey} onChange={e => setKey({ ...key, apiKey: e.target.value })} /></label>
            <label className="ofm-consent"><input type="checkbox" checked={key.consent} onChange={e => setKey({ ...key, consent: e.target.checked })} /> Entiendo que esto usa mi propia cuenta y puede generar costos.</label>
            {keyError && <p className="htk-error">{keyError}</p>}
            <button type="button" className="htk-button htk-button--accent" disabled={keyBusy || !key.apiKey.trim() || !key.consent} onClick={saveKey}>{keyBusy ? 'Validando…' : 'Conectar clave'}</button>
          </div>}
          {aiReady === true && <>
            <div className="ofm-chat-log htk-scroll">
              {!messages.length && <p className="htk-muted">Pedile al agente que escriba o cambie la película. Ej.: "Hacé un video de 10 segundos con un título y música de fondo".</p>}
              {messages.map((m, i) => <p key={i} className={`ofm-msg ofm-msg--${m.role}`}>{m.text}</p>)}
              {chatStatus && <p className="ofm-msg ofm-msg--status">{chatStatus}</p>}
            </div>
            <div className="ofm-chat-input">
              <textarea rows={2} value={draft} placeholder="Pedile algo al agente…" onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }} disabled={chatBusy} />
              <button type="button" className="htk-button htk-button--accent" disabled={chatBusy || !draft.trim()} onClick={sendChat}>{chatBusy ? '…' : 'Enviar'}</button>
            </div>
          </>}
        </div>}
      </aside>

      <div className="ofm-main">
        <div className="ofm-stage-wrap" ref={stageRef}>
          <div className="ofm-stage" style={{ width: STAGE_WIDTH * scale, height: STAGE_HEIGHT * scale }}>
            <div className="ofm-stage-inner" style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT, transform: `scale(${scale})` }}>
              {parsed.styleText && <style dangerouslySetInnerHTML={{ __html: parsed.styleText }} />}
              {parsed.tracks.map(track => track.clips.map(clip => {
                const active = t - clip.at >= 0 && t - clip.at < (durations[clip.id] ?? 4) / (clip.speed || 1) + 0.001;
                if (!active) return null;
                const common = { key: clip.id, className: clip.className, ref: el => { if (el) el.style.cssText = clip.style; } };
                if (clip.kind === 'page') {
                  const srcDoc = pageSources[clip.src];
                  if (srcDoc === undefined) return null;
                  return <iframe {...common} title={clip.src} srcDoc={srcDoc} sandbox="allow-scripts allow-same-origin" ref={el => { iframeRefs.current[clip.id] = el; if (el) el.style.cssText = clip.style; }} onLoad={() => onPageLoad(clip)} />;
                }
                const url = assetUrls[clip.src];
                if (!url) return null;
                if (clip.kind === 'image') return <img {...common} src={url} alt="" />;
                if (clip.kind === 'video') return <video {...common} src={url} muted={clip.volume === 0} ref={el => { mediaRefs.current[clip.id] = el; if (el) el.style.cssText = clip.style; }} onLoadedMetadata={e => onMediaMeta(clip, e.target)} />;
                return <audio key={clip.id} src={url} ref={el => { mediaRefs.current[clip.id] = el; }} onLoadedMetadata={e => onMediaMeta(clip, e.target)} />;
              }))}
              {!parsed.tracks.some(tr => tr.clips.length) && <p className="ofm-stage-empty">film.html no tiene clips todavía.</p>}
            </div>
          </div>
        </div>

        <div className="ofm-transport">
          <button type="button" className="htk-icon-button" aria-label={playing ? 'Pausar' : 'Reproducir'} onClick={() => setPlaying(p => !p)}>{playing ? '❚❚' : '▶'}</button>
          <span className="ofm-time">{fmtTime(t)} / {fmtTime(duration)}</span>
          <input className="ofm-scrubber" type="range" min={0} max={duration} step={0.05} value={Math.min(t, duration)} onChange={e => { setPlaying(false); setT(Number(e.target.value)); }} />
        </div>

        <div className="ofm-timeline">
          {parsed.tracks.map((track, i) => <div key={track.id} className="ofm-track">
            <span className="ofm-track-label">Pista {i + 1}</span>
            <div className="ofm-track-lane">
              {track.clips.map(clip => {
                const span = (durations[clip.id] ?? 4) / (clip.speed || 1);
                return <button key={clip.id} type="button" className={`ofm-clip ofm-clip--${clip.kind}`}
                  style={{ left: `${(clip.at / duration) * 100}%`, width: `${Math.max(1, (span / duration) * 100)}%` }}
                  title={clip.src} onClick={() => { setPlaying(false); setT(clip.at); }}>{clip.src}</button>;
              })}
            </div>
          </div>)}
          {!parsed.tracks.length && <p className="htk-muted">Sin pistas — editá film.html o pedile al agente que arme la primera escena.</p>}
        </div>
      </div>
    </div>}
  </motion.section>;

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>{shell}</div>, document.body);
}
