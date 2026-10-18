import React, { useCallback, useEffect, useState } from 'react';

// Seguridad > Red neuronal: Fase 0 de NEURAL_ROADMAP.md ("ver la red primero"). Monta el visor público (components/neural-topology-viewer.js,
// cargado como script en admin-dashboard.php) y añade una alerta de salud si la probabilidad de sesión limpia cae tras un despliegue reciente.
// Fuente de datos: GET /api/neural/estado, ya exenta del guard del periodo de plataforma (router.php) y pública (sin datos de cuentas).

const HEALTH_THRESHOLD = 0.35;          // below this, right after a deploy, something likely broke
const RECENT_DEPLOY_MINUTES = 60;       // "right after a deploy" window

const nf4 = n => (typeof n === 'number' ? n.toFixed(4) : '—');
const when = seconds => (seconds ? new Date(seconds * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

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
