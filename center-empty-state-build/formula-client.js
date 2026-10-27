export { FORMULA_FUNCTIONS } from './formula-functions.js';

const active = new Set(); let nextId = 0;
const fail = (code, message) => Object.assign(new Error(message), { code });
const abortError = () => Object.assign(fail('ABORT', 'Cálculo cancelado.'), { name: 'AbortError' });

export function evaluateFormula(expression, { signal } = {}) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 4096) return Promise.reject(fail('INVALID', 'Escribe una fórmula de hasta 4096 caracteres.'));
  if (signal?.aborted) return Promise.reject(abortError());
  if (!globalThis.Worker) return Promise.reject(fail('UNAVAILABLE', 'Este navegador no permite la calculadora local.'));
  while (active.size >= 2) active.values().next().value.cancel();
  return new Promise((resolve, reject) => {
    let worker, timer, done = false;
    const id = nextId++;
    const request = { cancel: () => finish(false, abortError()) };
    function finish(ok, value) { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', request.cancel); active.delete(request); worker?.terminate(); (ok ? resolve : reject)(value); }
    try {
      worker = new Worker('/components/markdown/formula-worker.js?v=1', { type: 'module', name: 'hashcod-formula' });
      active.add(request); signal?.addEventListener('abort', request.cancel, { once: true });
      timer = setTimeout(() => finish(false, fail('TIMEOUT', 'El cálculo tardó demasiado. Reduce el tamaño de la fórmula.')), 1500);
      worker.onerror = () => finish(false, fail('CALCULATION', 'No se pudo iniciar o completar el cálculo local.'));
      worker.onmessage = event => {
        const value = event.data;
        if (!value || value.id !== id || typeof value.ok !== 'boolean') return finish(false, fail('CALCULATION', 'La calculadora devolvió una respuesta no válida.'));
        if (!value.ok) return finish(false, fail(['INVALID', 'UNSUPPORTED', 'LIMIT', 'CALCULATION'].includes(value.code) ? value.code : 'CALCULATION', typeof value.error === 'string' ? value.error.slice(0, 300) : 'No se pudo calcular la fórmula.'));
        if (value.expression !== expression.trim() || !['number', 'boolean', 'string'].includes(typeof value.result) || (typeof value.result === 'number' && !Number.isFinite(value.result)) || (typeof value.result === 'string' && value.result.length > 2048)) return finish(false, fail('CALCULATION', 'La calculadora devolvió una respuesta no válida.'));
        finish(true, { result: value.result, expression: value.expression });
      };
      worker.postMessage({ id, expression });
    } catch { finish(false, fail('CALCULATION', 'No se pudo iniciar el cálculo local.')); }
  });
}
