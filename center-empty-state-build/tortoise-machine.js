// Machina Speculatrix (W. Grey Walter, 1948–49): the "tortoise" robot whose few reflexes make it explore, approach moderate light, withdraw from
// light that is too bright, dodge obstacles and refill its battery. This is the control law behind the Tortoise button: the platform's activity is
// the "light", the button's face is the "battery" (the more you use the platform, the lighter it gets).
//
//   sense     every interaction adds one unit of light; light fades with a short half-life (activity is a recent-history signal).
//   seek      no light (idle): the scanning eye sweeps, nothing is charged.                                (Walter: scanning)
//   approach  moderate light: positive phototaxis — it drives towards the light and charges its battery.   (Walter: phototaxis)
//   retreat   too much light (a burst of clicks): negative phototaxis — it backs off and does NOT charge,  (Walter: light too bright)
//             so mashing buttons cannot inflate the charge. The "too bright" threshold depends on the battery: a hungry tortoise (low charge)
//             tolerates brighter light than a full one, exactly like Walter's homeostat-like hutch behaviour.
//   obstacle  a blocked path (paywall, storage lock): the touch reflex — it flinches for a few seconds and turns away, charge untouched.
//   charge    battery in [0, 1]; each approach event adds GAIN·(1 − charge) (diminishing returns, never exceeds 1).
export const PARAMS = Object.freeze({ halfLifeMs: 6000, seekBelow: 0.5, gain: 0.012, brightBase: 3, brightSpread: 3, obstacleMs: 4000 });

export const initial = (now = 0) => ({ charge: 0, light: 0, at: now, events: 0, ignored: 0, obstacleUntil: 0 });

const clamp01 = n => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const decayed = (state, now) => {
  const dt = Math.max(0, now - state.at);
  return { ...state, light: state.light * Math.pow(0.5, dt / PARAMS.halfLifeMs), at: Math.max(now, state.at) };
};
/** Light level above which the tortoise withdraws; higher when the battery is low. */
export const brightThreshold = charge => PARAMS.brightBase + PARAMS.brightSpread * (1 - clamp01(charge));

/** 'seek' | 'approach' | 'retreat' | 'obstacle' at time `now`. */
export function modeAt(state, now) {
  if (now < state.obstacleUntil) return 'obstacle';
  const light = decayed(state, now).light;
  if (light < PARAMS.seekBelow) return 'seek';
  return light > brightThreshold(state.charge) ? 'retreat' : 'approach';
}

/** An interaction happened (a click, a tool opened, an upload…). Returns the next state; `weight` scales the stimulus. */
export function stimulus(state, now, weight = 1) {
  const next = decayed(state, now);
  next.light += weight;
  const mode = modeAt(next, now);
  if (mode === 'approach') { next.charge = clamp01(next.charge + PARAMS.gain * (1 - next.charge) * weight); next.events += 1; }
  else if (mode === 'retreat') next.ignored += 1;
  return next;
}

/** The path is blocked: touch reflex. */
export const bump = (state, now) => ({ ...decayed(state, now), obstacleUntil: now + PARAMS.obstacleMs });

/* ---- appearance: the face of the button is the battery ---- */
/** Face lightness in percent: nearly black when new, white (like the other buttons) when fully charged. */
export const faceLightness = charge => Math.round((8 + 92 * clamp01(charge)) * 10) / 10;
/** Icon ink that keeps contrast against the face. */
export const inkFor = charge => (faceLightness(charge) > 52 ? '#0a0a0a' : '#fafafa');

export const MODE_TEXT = Object.freeze({
  seek: ['Explorando', 'Sin actividad reciente: el ojo explorador barre el entorno buscando luz.'],
  approach: ['Acercándose a la luz', 'Actividad moderada: avanza hacia la luz y carga su batería.'],
  retreat: ['Retirándose', 'Demasiada luz de golpe: retrocede y no carga (las ráfagas de clics no cuentan).'],
  obstacle: ['Esquivando un obstáculo', 'Camino bloqueado (plan o almacenamiento): se aparta y sigue explorando.'],
});

/* ---- persistence (plain data; the caller decides where to keep it) ---- */
export const serialize = state => JSON.stringify({ v: 1, charge: state.charge, light: state.light, at: state.at, events: state.events, ignored: state.ignored });
export function restore(text, now) {
  try {
    const data = JSON.parse(text);
    if (!data || data.v !== 1) return initial(now);
    const state = { ...initial(now), charge: clamp01(data.charge), light: Math.max(0, Number(data.light) || 0), at: Number(data.at) || now, events: Math.max(0, Math.floor(Number(data.events) || 0)), ignored: Math.max(0, Math.floor(Number(data.ignored) || 0)) };
    return decayed(state, now);
  } catch { return initial(now); }
}
