import React, { useCallback, useEffect, useState } from 'react';

// Seguridad > Red neuronal: Fase 0 de NEURAL_ROADMAP.md ("ver la red primero"). Monta el visor público (components/neural-topology-viewer.js,
// cargado como script en admin-dashboard.php) y añade una alerta de salud si la probabilidad de sesión limpia cae tras un despliegue reciente.
// Fuente de datos: GET /api/neural/estado, ya exenta del guard del periodo de plataforma (router.php) y pública (sin datos de cuentas).

const HEALTH_THRESHOLD = 0.35;          // below this, right after a deploy, something likely broke
const RECENT_DEPLOY_MINUTES = 60;       // "right after a deploy" window

const nf4 = n => (typeof n === 'number' ? n.toFixed(4) : '—');
const when = seconds => (seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// Same node labels as components/neural-topology-viewer.js (kept in one place there; duplicated here only as display strings, never as logic).
const NODE_LABELS = ['N0 (Repo)', 'N1 (Periodo)', 'N2 (Duración)', 'N3 (Editor)', 'N4 (Ejecuciones)', 'N5 (Deploy)', 'N6 (Errores)', 'N7 (Latencia)', 'N8 (Cierre)'];

/**
 * "Inspector card": the same visual/JSON shape as a browser element-inspector card (version, brand, cards[] with a colored tag/classes/size
 * block), but describing the live HIN network instead of a DOM element. Reusable once the Fase 5 catalog (NEURAL_ROADMAP.md) has packages to show.
 */
function neuralInspectorCard(data) {
  const steps = data?.pasos_entrenados, weights = data?.pesos_nodos || [];
  return {
    version: '1.0', brand: 'hashcod',
    cards: [{
      id: 'hin-produccion', type: 'neural-net-inspector', icon: 'neural-net',
      network: { name: 'HIN 9mrn 1Ymrn', nodes: NODE_LABELS, regions: Object.keys(data?.evaluacion_actual?.desglose_secuencia_grupos || {}) },
      size: { steps: typeof steps === 'number' ? steps : null, params: weights.length, unit: 'pasos' },
      style: { nameColor: '#881280', nodeColor: '#1A1AA6', sizeColor: '#5F6368', background: '#FFFFFF', radius: 6, shadow: '0 2px 8px rgba(0,0,0,0.2)' },
    }],
  };
}

function InspectorCard({ card }) {
  const { network, size, style } = card;
  return <div className="hadm-neural-inspector" style={{ background: style.background, borderRadius: style.radius, boxShadow: style.shadow }}>
    <p style={{ color: style.nameColor }}>{network.name}</p>
    <p style={{ color: style.nodeColor }}>{network.nodes.join('.')}</p>
    <p style={{ color: style.sizeColor }}>{size.steps ?? '—'} {size.unit} · {size.params} parámetros · {network.regions.length} regiones</p>
  </div>;
}

function useNeuralStatus() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/neural/estado', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer el estado de la red.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo leer el estado de la red.' })); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  return [state, load];
}

export default function NeuralView() {
  const [state, load] = useNeuralStatus();
  const { data } = state;
  const p = data?.evaluacion_actual?.prediccion_global;
  const minutes = data?.contexto?.minutos_desde_deploy;
  const unhealthy = typeof p === 'number' && typeof minutes === 'number' && minutes <= RECENT_DEPLOY_MINUTES && p < HEALTH_THRESHOLD;

  return <div className="hadm-sub-stack">
    {unhealthy && <p className="hadm-warning" role="alert" data-testid="neural-health-alert">
      La probabilidad de sesión limpia ({nf4(p)}) está por debajo de {HEALTH_THRESHOLD} a los {Math.round(minutes)} min de un despliegue — puede indicar un problema introducido por ese cambio.
    </p>}
    {state.status === 'error' && <p className="hadm-warning" role="alert">No se pudo leer el estado: {state.error} <button type="button" className="hadm-leave" onClick={load}>Reintentar</button></p>}
    <section className="hadm-card hadm-sub-card" aria-labelledby="hadm-neural-title">
      <h2 id="hadm-neural-title">Red neuronal</h2>
      <p className="hadm-note">Topología HIN en vivo: pesos, integrales por región y predicción actual. Fuente: GET /api/neural/estado (pública, solo contadores).</p>
      {data && <>
        <InspectorCard card={neuralInspectorCard(data).cards[0]} />
        <details className="hadm-neural-json"><summary>Ver JSON</summary><pre>{JSON.stringify(neuralInspectorCard(data), null, 2)}</pre></details>
      </>}
      <hashcod-neural-viewer></hashcod-neural-viewer>
    </section>
    <div className="hadm-sess-summary">
      <section className="hadm-card hadm-sess-stat"><h3>Pasos entrenados</h3><p className="hadm-stat-value">{data?.pasos_entrenados ?? '—'}</p></section>
      <section className="hadm-card hadm-sess-stat"><h3>Sesiones limpias</h3><p className="hadm-stat-value">{data?.sesiones?.limpias ?? '—'}</p></section>
      <section className="hadm-card hadm-sess-stat"><h3>Sesiones caídas</h3><p className="hadm-stat-value">{data?.sesiones?.caidas ?? '—'}</p></section>
    </div>
    <p className="hadm-note">Pérdida media: {nf4(data?.perdida_media)} · Predicción global actual: {nf4(p)} · Actualizado: {when(data?.actualizado)}</p>
  </div>;
}
