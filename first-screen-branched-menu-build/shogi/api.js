// /api/shogi (shogi-api.php): el servidor guarda la partida y su motor decide cada jugada.
const HEADERS = { 'X-Requested-With': 'XMLHttpRequest' };

async function call(init, query = '') {
  let response, data = null;
  try {
    response = await fetch('/api/shogi' + query, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { ...HEADERS, ...(init.headers || {}) } });
    data = await response.json();
  } catch {
    throw Object.assign(new Error('Sin conexión con el servidor. Revisa tu red e intenta de nuevo.'), { status: 0 });
  }
  if (!response.ok || !data?.ok) throw Object.assign(new Error(data?.error || 'No se pudo completar.'), { status: response.status, data });
  return data;
}

export const loadGame = () => call({ method: 'GET' });
export const loadPly = ply => call({ method: 'GET' }, '?ply=' + ply);
export const act = (action, body = {}) => call({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });

// Golpe de madera: un ruido corto filtrado (sin archivos de audio). Se crea con el primer gesto de la persona.
let audio = null;
export function playClack(strength = 1) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') void audio.resume();
    const t = audio.currentTime, len = Math.floor(audio.sampleRate * 0.09);
    const buffer = audio.createBuffer(1, len, audio.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
    const src = audio.createBufferSource(); src.buffer = buffer;
    const band = audio.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 1150; band.Q.value = 2.2;
    const body = audio.createOscillator(); body.type = 'sine'; body.frequency.setValueAtTime(240, t); body.frequency.exponentialRampToValueAtTime(120, t + 0.08);
    const gain = audio.createGain(); gain.gain.setValueAtTime(0.55 * strength, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    const bodyGain = audio.createGain(); bodyGain.gain.setValueAtTime(0.18 * strength, t); bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(band).connect(gain).connect(audio.destination);
    body.connect(bodyGain).connect(audio.destination);
    src.start(t); body.start(t); body.stop(t + 0.1);
  } catch { /* sin audio: el juego sigue igual */ }
}
