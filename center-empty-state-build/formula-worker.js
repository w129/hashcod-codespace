import { evaluateFormulaExpression } from './formula-engine.js';

self.onmessage = event => {
  const data = event.data;
  if (!data || !Number.isSafeInteger(data.id) || data.id < 0 || typeof data.expression !== 'string' || data.expression.length > 4096) return;
  try { self.postMessage({ id: data.id, ok: true, ...evaluateFormulaExpression(data.expression) }); }
  catch (cause) { self.postMessage({ id: data.id, ok: false, code: ['INVALID', 'UNSUPPORTED', 'LIMIT', 'CALCULATION'].includes(cause.code) ? cause.code : 'CALCULATION', error: typeof cause.message === 'string' && cause.code ? cause.message.slice(0, 300) : 'No se pudo calcular la fórmula.' }); }
};
