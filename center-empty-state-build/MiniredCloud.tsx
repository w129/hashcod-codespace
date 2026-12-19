import React, { useEffect, useRef, useState } from 'react';
import { stringify } from 'yaml';
import { Cloud, Upload, ArrowUpRight, Check, Download, Link, RefreshCw, Brain, Plus, Trash2 } from 'lucide-react';
import './minired-cloud.css';

const splitSkills = value => [...new Set(value.split(/[,;\n]/).map(skill => skill.trim()).filter(Boolean))];
const normalizeCode = value => value.toUpperCase().replace(/[^A-F0-9]/g, '').slice(0, 8);
const jsonPost = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const emptyRole = () => ({ nombre: '', comportamiento_a: 0.7, skills: '' });

async function request(path, options = {}, signal) {
  let response;
  try { response = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store', signal }); }
  catch (error) { if (error.name === 'AbortError') throw error; throw new Error('No se pudo conectar con la plataforma. Inténtalo de nuevo.'); }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'No se pudo completar la solicitud. Inténtalo de nuevo.');
  return data;
}

function Message({ error, children }) { return children ? <p className={`mnc-message${error ? ' mnc-message--error' : ''}`} role={error ? 'alert' : 'status'}>{children}</p> : null; }

export default function MiniredCloud() {
  const [model, setModel] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState('');
  const [modelFile, setModelFile] = useState(null);
  const [metadataFile, setMetadataFile] = useState(null);
  const [skills, setSkills] = useState('');
  const [prediction, setPrediction] = useState(null);
  const [predictionSkills, setPredictionSkills] = useState([]);
  const [correctRole, setCorrectRole] = useState('');
  const [feedbackMode, setFeedbackMode] = useState('prediction');
  const [connection, setConnection] = useState(null);
  const [busy, setBusy] = useState<Record<string, any>>({});
  const [messages, setMessages] = useState<Record<string, any>>({});
  const [trainRoles, setTrainRoles] = useState([emptyRole(), emptyRole()]);
  const [trainResult, setTrainResult] = useState(null);
  const alive = useRef(true);
  const controllers = useRef(new Set<AbortController>());

  useEffect(() => { alive.current = true; return () => { alive.current = false; controllers.current.forEach(controller => controller.abort()); }; }, []);
  useEffect(() => {
    if (!connection) return undefined;
    // Measure a server-provided lifetime; a user's device clock may be ahead or behind.
    const serverNow = typeof connection.server_now === 'number' ? connection.server_now * 1000 : Date.parse(connection.server_now);
    const lifetime = Number(connection.expires_in) > 0 ? Number(connection.expires_in) * 1000 : Date.parse(connection.expires_at) - serverNow;
    const ms = Math.min(lifetime, 15 * 60 * 1000);
    if (!Number.isFinite(ms) || ms <= 0) { setConnection(null); return undefined; }
    const timeout = setTimeout(() => setConnection(null), Math.min(ms, 2147483647));
    return () => clearTimeout(timeout);
  }, [connection]);

  async function run(key, work) {
    const controller = new AbortController(); controllers.current.add(controller);
    setBusy(previous => ({ ...previous, [key]: true }));
    setMessages(previous => ({ ...previous, [key]: null }));
    try { await work(controller.signal); }
    catch (error) { if (alive.current && error.name !== 'AbortError') setMessages(previous => ({ ...previous, [key]: { error: true, text: error.message } })); }
    finally { controllers.current.delete(controller); if (alive.current) setBusy(previous => ({ ...previous, [key]: false })); }
  }
  async function refresh(signal) {
    const data = await request('/api/minired/status', {}, signal);
    if (alive.current) { setModel(data); setStatusError(''); }
  }
  useEffect(() => {
    const controller = new AbortController(); controllers.current.add(controller);
    refresh(controller.signal).catch(error => { if (error.name !== 'AbortError' && alive.current) setStatusError(error.message); })
      .finally(() => { controllers.current.delete(controller); if (alive.current) setLoading(false); });
    return () => controller.abort();
  }, []);
  const notice = key => <Message error={messages[key]?.error}>{messages[key]?.text}</Message>;
  const validCode = code.length === 8;
  const currentSkills = splitSkills(skills);
  const roles = model?.roles || [];

  function upload(event) {
    event.preventDefault();
    if (!modelFile || !metadataFile || !validCode || busy.upload) return;
    run('upload', async signal => {
      const form = new FormData(); form.append('model', modelFile); form.append('metadata', metadataFile); form.append('factory_code', code);
      const data = await request('/api/minired/package', { method: 'POST', body: form }, signal);
      if (!alive.current) return;
      setModel(data); setPrediction(null); setPredictionSkills([]); setCorrectRole(''); setStatusError('');
      setMessages(previous => ({ ...previous, upload: { text: 'Modelo y diccionario publicados juntos. La nueva versión ya está activa.' } }));
    });
  }
  function infer(event) {
    event.preventDefault(); if (!currentSkills.length || busy.predict) return;
    const submittedSkills = [...currentSkills];
    run('predict', async signal => {
      const data = await request('/api/predecir-rol', jsonPost({ skills_usuario: submittedSkills }), signal);
      if (!alive.current) return;
      setPrediction(data); setPredictionSkills(submittedSkills); setCorrectRole(data.rol_recomendado); setFeedbackMode('prediction');
    });
  }
  function feedback(event) {
    event.preventDefault(); if (!correctRole || busy.feedback) return;
    const payload = feedbackMode === 'prediction' && prediction
      ? { prediction_id: prediction.prediction_id, rol_correcto: correctRole }
      : { skills_usuario: currentSkills, rol_correcto: correctRole };
    run('feedback', async signal => {
      await request('/api/minired/feedback', jsonPost(payload), signal);
      if (alive.current) setMessages(previous => ({ ...previous, feedback: { text: 'Observación guardada. Ya puedes exportarla para reentrenar en Oblivious.' } }));
    });
  }
  function exportYaml() {
    run('export', async signal => {
      let cursor = 0; const observations = []; const seen = new Set(); let complete = false;
      for (let page = 0; page < 200; page += 1) {
        const data = await request(`/api/exportar-yaml-aprendido?after=${encodeURIComponent(cursor)}&limit=500`, {}, signal);
        if (!Array.isArray(data.observations)) throw new Error('La exportación recibida no tiene un formato válido.');
        observations.push(...data.observations);
        if (observations.length > 100000) throw new Error('La exportación supera el límite. Descárgala desde tu software local.');
        if (!data.has_more) { complete = true; break; }
        const next = Number(data.next_cursor);
        if (!Number.isSafeInteger(next) || next <= cursor || seen.has(next)) throw new Error('No se pudo continuar la exportación de forma segura.');
        seen.add(next); cursor = next;
      }
      if (!complete) throw new Error('La exportación supera el límite de páginas. Descárgala desde tu software local.');
      if (!alive.current) return;
      const blob = new Blob([stringify({ schema_version: 1, source: 'hashcod-minired-feedback', observations })], { type: 'application/yaml;charset=utf-8' });
      const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
      anchor.href = url; anchor.download = 'aprendizaje-minired.yaml'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessages(previous => ({ ...previous, export: { text: `${observations.length} observaciones exportadas en un único archivo YAML.` } }));
    });
  }
  function connect(event) {
    event.preventDefault(); if (!validCode || busy.connection) return;
    setConnection(null);
    run('connection', async signal => {
      const data = await request('/api/minired/connection', jsonPost({ factory_code: code }), signal);
      if (alive.current) setConnection(data);
    });
  }
  async function copyToken() {
    try { await navigator.clipboard.writeText(connection.token); setMessages(previous => ({ ...previous, connection: { text: 'Token copiado.' } })); }
    catch { setMessages(previous => ({ ...previous, connection: { error: true, text: 'No se pudo copiar. Selecciona el token y cópialo manualmente.' } })); }
  }

  function updateTrainRole(index, field, value) {
    setTrainRoles(previous => previous.map((role, i) => (i === index ? { ...role, [field]: value } : role)));
  }
  function addTrainRole() { setTrainRoles(previous => [...previous, emptyRole()]); }
  function removeTrainRole(index) { setTrainRoles(previous => previous.filter((_, i) => i !== index)); }
  const trainRolesValid = trainRoles.length >= 2 && trainRoles.every(role => role.nombre.trim() && splitSkills(role.skills).length > 0);

  function train(event) {
    event.preventDefault(); if (!trainRolesValid || busy.train) return;
    const roles = trainRoles.map(role => ({
      nombre: role.nombre.trim(), comportamiento_a: Number(role.comportamiento_a),
      skills: splitSkills(role.skills),
    }));
    run('train', async signal => {
      const data = await request('/api/minired/entrenar-mrn-a01', jsonPost({ roles_skills: { roles }, epocas: 400 }), signal);
      if (!alive.current) return;
      setModel(data); setTrainResult(data); setStatusError('');
      setMessages(previous => ({ ...previous, train: { text: 'Minired mrn A-01 entrenada y publicada. Ya está activa.' } }));
    });
  }

  return <div className="mnc" id="hhf-cloud-panel" role="tabpanel" aria-labelledby="hhf-cloud-tab">
    <div className="mnc-intro"><div><span className="mnc-eyebrow">OBLIVIOUS ↔ HASHCOD</span><h3>Tu minired, en la nube.</h3><p>Publica desde tu equipo, consulta roles en vivo y devuelve lo aprendido a tu editor local.</p></div><Cloud size={34} aria-hidden="true" /></div>
    <section className="mnc-status" aria-label="Estado del modelo">
      <div><span className={`mnc-dot${model?.active ? ' is-active' : ''}`} aria-hidden="true" /><strong>{loading ? 'Consultando modelo…' : model?.active ? 'Modelo activo' : model ? 'Sin modelo publicado' : 'Estado no disponible'}</strong></div>
      {model?.active && <dl><div><dt>Versión</dt><dd>{model.version}</dd></div><div><dt>Skills</dt><dd>{model.skills_count}</dd></div><div><dt>Roles</dt><dd>{model.roles_count}</dd></div></dl>}
      <button type="button" className="mnc-icon" aria-label="Actualizar estado" disabled={busy.status || loading} onClick={() => run('status', refresh)}><RefreshCw size={16} /></button>
    </section>
    <Message error>{statusError}</Message>{notice('status')}
    <div className="mnc-grid">
      <section className="mnc-card mnc-card--wide"><span className="mnc-step">00 / FABRICAR</span><h4><Brain size={18} />Entrena una mrn A-01</h4><p>Define roles y sus skills. La fábrica entrena la topología receptora (4 fases de entrada, 21 de transporte) con backprop real y publica el paquete ONNX directamente, sin pasar por Oblivious.</p>
        <form onSubmit={train}>
          {trainRoles.map((role, index) => <div className="mnc-role-row" key={index}>
            <input placeholder="Nombre del rol" value={role.nombre} onChange={event => updateTrainRole(index, 'nombre', event.target.value)} maxLength={200} />
            <input type="number" min={0} max={1} step={0.05} value={role.comportamiento_a} onChange={event => updateTrainRole(index, 'comportamiento_a', event.target.value)} title="comportamiento_a" />
            <input placeholder="skills: python, docker, aws" value={role.skills} onChange={event => updateTrainRole(index, 'skills', event.target.value)} />
            <button type="button" className="mnc-icon" aria-label="Eliminar rol" disabled={trainRoles.length <= 2} onClick={() => removeTrainRole(index)}><Trash2 size={14} /></button>
          </div>)}
          <button type="button" className="mnc-button mnc-button--secondary" onClick={addTrainRole}><Plus size={15} />Añadir rol</button>
          <button className="mnc-button" disabled={!trainRolesValid || busy.train}>{busy.train ? 'Entrenando 4+21 fases…' : 'Entrenar y publicar'}<Brain size={15} /></button>
        </form>{notice('train')}
        {trainResult?.auditoria_dedicacion && <div className="mnc-audit"><span>DEDICACIÓN DE LAS 21 FASES DE TRANSPORTE</span>{trainResult.auditoria_dedicacion.fases_transporte.map(fase => <div className="mnc-audit-row" key={fase.fase}><span>{String(fase.fase).padStart(2, '0')}. {fase.origen} → {fase.destino}{fase.receptor ? ' ★' : ''}</span><div className="mnc-audit-bar"><div style={{ width: `${(fase.dedicacion * 100).toFixed(1)}%` }} /></div><b>{(fase.dedicacion * 100).toFixed(1)}%</b></div>)}</div>}
      </section>
      <section className="mnc-card"><span className="mnc-step">01 / CONECTAR</span><h4><Link size={18} />Conecta tu software local</h4><p>Usa el código vigente de <strong>Admin → Seguridad</strong>. El token dura 15 minutos y solo permanece en esta ventana.</p>
        <form onSubmit={connect}><label className="mnc-label" htmlFor="mnc-code">Código de fábrica</label><input id="mnc-code" value={code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code} onChange={event => setCode(normalizeCode(event.target.value))} autoComplete="off" spellCheck={false} placeholder="ABCD-1234" />
          <button className="mnc-button" disabled={!validCode || busy.connection}>{busy.connection ? 'Conectando…' : 'Generar conexión temporal'}<ArrowUpRight size={15} /></button></form>
        {connection && <div className="mnc-connection"><label className="mnc-label" htmlFor="mnc-url">URL Plataforma Virtual</label><input id="mnc-url" value={connection.base_url} readOnly /><label className="mnc-label" htmlFor="mnc-token">Bearer / X-API-Key</label><textarea id="mnc-token" readOnly value={connection.token} rows={3} autoComplete="off" spellCheck={false} /><button type="button" className="mnc-button mnc-button--secondary" onClick={copyToken}>Copiar token</button><p>Vence a las {new Date(connection.expires_at).toLocaleTimeString()}.</p><ol><li>Abre <strong>Oblivious → Roles &amp; Skills</strong>.</li><li>Pega la URL y el token en sus campos correspondientes.</li><li>Selecciona <strong>Subir POST API-First (/api/desplegar)</strong>.</li></ol></div>}{notice('connection')}
      </section>
      <section className="mnc-card"><span className="mnc-step">02 / PUBLICAR</span><h4><Upload size={18} />Publica un paquete</h4><p>El modelo y sus metadatos se validan y activan juntos, sin interrumpir las consultas a la versión anterior.</p>
        <form onSubmit={upload}><label className="mnc-label" htmlFor="mnc-model">Modelo · minired.onnx</label><input id="mnc-model" type="file" accept=".onnx" onChange={event => setModelFile(event.target.files?.[0] || null)} required /><label className="mnc-label" htmlFor="mnc-metadata">Diccionario · metadata.json</label><input id="mnc-metadata" type="file" accept=".json,application/json" onChange={event => setMetadataFile(event.target.files?.[0] || null)} required /><p className="mnc-hint">Usa el código de fábrica introducido en Conectar.</p><button className="mnc-button" disabled={!modelFile || !metadataFile || !validCode || busy.upload}>{busy.upload ? 'Validando y publicando…' : 'Publicar paquete'}<Upload size={15} /></button></form>{notice('upload')}
      </section>
      <section className="mnc-card"><span className="mnc-step">03 / CONSULTAR</span><h4><Cloud size={18} />Encuentra el rol</h4><p>Separa las skills con comas o saltos de línea. La minired usa el diccionario de la versión activa.</p><form onSubmit={infer}><label className="mnc-label" htmlFor="mnc-skills">Skills del usuario</label><textarea id="mnc-skills" placeholder="python, docker" rows={3} value={skills} onChange={event => setSkills(event.target.value)} maxLength={12000} /><button className="mnc-button" disabled={!currentSkills.length || !model?.active || busy.predict}>{busy.predict ? 'Consultando…' : 'Predecir rol'}<ArrowUpRight size={15} /></button></form>{notice('predict')}
        {prediction && <div className="mnc-result" aria-live="polite"><span>ROL RECOMENDADO</span><strong>{prediction.rol_recomendado}</strong><div className="mnc-affinity"><b>{Number(prediction.porcentaje_afinidad ?? prediction.afinidad * 100).toFixed(1)}%</b><span>afinidad del modelo</span></div><p>Skills consultadas: {predictionSkills.join(', ')}</p>{prediction.skills_desconocidas?.length > 0 && <p>Fuera del diccionario: {prediction.skills_desconocidas.join(', ')}</p>}<small>Versión {prediction.version}. La afinidad es una puntuación del modelo.</small></div>}
      </section>
      <section className="mnc-card"><span className="mnc-step">04 / APRENDER</span><h4><Check size={18} />Valida y devuelve lo aprendido</h4><p>Guarda una corrección o valida un perfil. Exporta las observaciones a Oblivious, reentrena allí y vuelve a publicar el paquete.</p><form onSubmit={feedback}><label className="mnc-label" htmlFor="mnc-feedback-mode">Tipo de observación</label><select id="mnc-feedback-mode" value={feedbackMode} onChange={event => { setFeedbackMode(event.target.value); setMessages(previous => ({ ...previous, feedback: null })); }}><option value="prediction" disabled={!prediction}>Corregir / validar última predicción</option><option value="profile">Validar las skills del formulario</option></select><label className="mnc-label" htmlFor="mnc-role">Rol correcto</label><select id="mnc-role" value={correctRole} onChange={event => setCorrectRole(event.target.value)}><option value="">Selecciona un rol</option>{roles.map(role => <option key={role} value={role}>{role}</option>)}</select><button className="mnc-button" disabled={busy.feedback || !correctRole || (feedbackMode === 'prediction' ? !prediction : !currentSkills.length)}>{busy.feedback ? 'Guardando…' : 'Guardar observación'}<Check size={15} /></button></form>{notice('feedback')}<div className="mnc-export"><button type="button" className="mnc-button mnc-button--secondary" onClick={exportYaml} disabled={busy.export}>{busy.export ? 'Preparando todas las páginas…' : 'Descargar aprendizaje YAML'}<Download size={15} /></button>{notice('export')}</div><p className="mnc-hint">Guardar feedback no modifica ni reentrena automáticamente el modelo activo.</p>
      </section>
    </div>
  </div>;
}
