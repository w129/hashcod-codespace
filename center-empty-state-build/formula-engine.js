import * as Formula from '@formulajs/formulajs';
import { FORMULA_FUNCTIONS } from './formula-functions.js';

const MAX_TOKENS = 512, MAX_DEPTH = 16, MAX_ARRAY = 256, MAX_CALLS = 64;
const error = (code, message) => Object.assign(new Error(message), { code });
const functions = Object.create(null);
for (const { id } of FORMULA_FUNCTIONS) {
  const [name, member] = id.split('.');
  const fn = member ? Formula[name]?.[member] : Formula[name];
  if (typeof fn !== 'function') throw new Error(`Missing Formula.js function: ${id}`);
  functions[id] = fn;
}

function tokenize(source) {
  const tokens = []; let position = 0;
  while (position < source.length) {
    const rest = source.slice(position), space = /^\s+/.exec(rest);
    if (space) { position += space[0].length; continue; }
    if (tokens.length >= MAX_TOKENS) throw error('LIMIT', 'La fórmula contiene demasiados elementos.');
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      const value = Number(number[0]);
      if (!Number.isFinite(value)) throw error('INVALID', 'Los números deben ser finitos.');
      tokens.push({ kind: 'value', value }); position += number[0].length; continue;
    }
    const identifier = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?/.exec(rest);
    if (identifier) { tokens.push({ kind: 'name', value: identifier[0].toUpperCase() }); position += identifier[0].length; continue; }
    const character = source[position];
    if (character === '"' || character === "'") {
      const quote = character; let value = ''; position++;
      while (position < source.length && source[position] !== quote) {
        if (source[position] === '\\' || /[\x00-\x1f\x7f]/.test(source[position])) throw error('INVALID', 'Las cadenas no admiten escapes ni caracteres de control.');
        value += source[position++];
        if (value.length > 256) throw error('LIMIT', 'Cada cadena admite hasta 256 caracteres.');
      }
      if (source[position] !== quote) throw error('INVALID', 'Falta cerrar una cadena de texto.');
      position++; tokens.push({ kind: 'value', value }); continue;
    }
    if ('+-*/^(),;[]'.includes(character)) { tokens.push({ kind: character === ';' ? ',' : character }); position++; continue; }
    throw error('INVALID', 'Usa números, funciones disponibles y operadores + - * / ^.');
  }
  return tokens;
}

export function evaluateFormulaExpression(expression) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 4096) throw error('INVALID', 'Escribe una fórmula de hasta 4096 caracteres.');
  const source = expression.trim().replace(/^=/, '');
  const tokens = tokenize(source); let index = 0, calls = 0, arrayItems = 0;
  const take = kind => tokens[index]?.kind === kind ? tokens[index++] : null;
  const expect = kind => { if (!take(kind)) throw error('INVALID', 'Revisa los paréntesis y separadores de la fórmula.'); };
  const numeric = value => { if (typeof value !== 'number' || !Number.isFinite(value)) throw error('CALCULATION', 'Esta operación necesita números finitos.'); return value; };
  const finite = value => { if (!Number.isFinite(value)) throw error('CALCULATION', 'El resultado no es un número finito.'); return value; };
  function primary(depth) {
    if (depth > MAX_DEPTH) throw error('LIMIT', 'La fórmula tiene demasiados niveles de anidación.');
    const value = take('value'); if (value) return value.value;
    if (take('(')) { const inner = additive(depth + 1); expect(')'); return inner; }
    if (take('[')) {
      const values = [];
      if (!take(']')) {
        do { if (++arrayItems > MAX_ARRAY) throw error('LIMIT', 'Los arreglos admiten hasta 256 elementos en total.'); values.push(additive(depth + 1)); } while (take(','));
        expect(']');
      }
      return values;
    }
    const name = take('name');
    if (name) {
      if (name.value === 'TRUE' || name.value === 'FALSE') return name.value === 'TRUE';
      if (!Object.hasOwn(functions, name.value)) throw error('UNSUPPORTED', 'Esta función no está disponible en la calculadora.');
      if (++calls > MAX_CALLS) throw error('LIMIT', 'La fórmula contiene demasiadas llamadas a funciones.');
      expect('('); const args = [];
      if (!take(')')) { do { args.push(additive(depth + 1)); } while (take(',')); expect(')'); }
      let result;
      try { result = functions[name.value](...args); } catch { throw error('CALCULATION', 'La función no pudo calcularse con esos argumentos.'); }
      if (result instanceof Error || (typeof result !== 'number' && typeof result !== 'boolean' && typeof result !== 'string')) throw error('CALCULATION', 'La función devolvió un error matemático.');
      if (typeof result === 'number') finite(result);
      if (typeof result === 'string' && result.length > 2048) throw error('LIMIT', 'El resultado supera el tamaño permitido.');
      return result;
    }
    throw error('INVALID', 'Falta un número, función o expresión válida.');
  }
  function power(depth) { const left = primary(depth); return take('^') ? finite(numeric(left) ** numeric(unary(depth + 1))) : left; }
  function unary(depth) { if (depth > MAX_DEPTH) throw error('LIMIT', 'La fórmula tiene demasiados niveles de anidación.'); if (take('+')) return numeric(unary(depth + 1)); if (take('-')) return -numeric(unary(depth + 1)); return power(depth); }
  function multiply(depth) { let value = unary(depth); while (tokens[index]?.kind === '*' || tokens[index]?.kind === '/') { const operator = tokens[index++].kind, right = unary(depth); value = finite(operator === '*' ? numeric(value) * numeric(right) : numeric(value) / numeric(right)); } return value; }
  function additive(depth) { let value = multiply(depth); while (tokens[index]?.kind === '+' || tokens[index]?.kind === '-') { const operator = tokens[index++].kind, right = multiply(depth); value = finite(operator === '+' ? numeric(value) + numeric(right) : numeric(value) - numeric(right)); } return value; }
  const result = additive(0);
  if (index !== tokens.length || Array.isArray(result)) throw error('INVALID', 'La fórmula debe producir un único resultado; no se admiten referencias de celdas ni código.');
  return { expression: expression.trim(), result };
}
