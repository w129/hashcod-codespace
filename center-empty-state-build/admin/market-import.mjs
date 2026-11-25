export const MARKET_IMPORT_BYTES = 256 * 1024;
export const MARKET_IMPORT_ROWS = 2000;

const DECIMAL = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i;
const ISO_TIME = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/i;

function number(value) {
  if (typeof value === 'string' && DECIMAL.test(value.trim())) return Number(value);
  return typeof value === 'number' ? value : NaN;
}

function timeInSeconds(value) {
  let time = number(value);
  if (typeof value === 'string' && ISO_TIME.test(value.trim())) {
    const text = value.trim();
    const day = new Date(`${text.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== text.slice(0, 10)) return NaN;
    time = Date.parse(text) / 1000;
  }
  if (time >= 1e12) time /= 1000;
  return time;
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) throw new Error('El CSV necesita una cabecera y al menos una fila.');
  if (lines.length - 1 > MARKET_IMPORT_ROWS) throw new Error(`Importa hasta ${MARKET_IMPORT_ROWS} velas por archivo.`);
  const delimiter = lines[0].includes(';') ? ';' : ',';
  const split = line => line.split(delimiter).map(cell => cell.trim().replace(/^"([^"\r\n]*)"$/, '$1'));
  const headers = split(lines[0]).map(cell => cell.toLowerCase());
  const fields = ['open', 'high', 'low', 'close'];
  if (new Set(headers).size !== headers.length || fields.some(field => !headers.includes(field)) ||
      !['time', 'timestamp', 'date'].some(field => headers.includes(field))) {
    throw new Error('La cabecera CSV debe incluir time, open, high, low y close. volume es opcional.');
  }
  return lines.slice(1).map((line, index) => {
    const cells = split(line);
    if (cells.length !== headers.length) throw new Error(`La línea ${index + 2} del CSV tiene columnas incompletas.`);
    return Object.fromEntries(headers.map((header, column) => [header, cells[column]]));
  });
}

const RUNNER_INTERVALS = { '1s': 1000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };

function snapshotRows(snapshot, context) {
  if (snapshot.mode !== 'live' || snapshot.symbol !== context.symbol ||
      snapshot.interval_ms !== RUNNER_INTERVALS[context.interval] || !Array.isArray(snapshot.candles) ||
      snapshot.candles.length > 500) throw new Error('La instantánea debe estar en modo live y coincidir con el símbolo y el intervalo seleccionados.');
  const rows = [];
  for (const entry of snapshot.candles) {
    if (entry?.type !== 'candle' || entry.mode !== 'live' || entry.synthetic !== false ||
        entry.interval_ms !== snapshot.interval_ms || typeof entry.closed !== 'boolean' ||
        typeof entry.no_trade !== 'boolean' || !Number.isSafeInteger(entry.candle?.timestamp) ||
        entry.candle.timestamp % snapshot.interval_ms !== 0) throw new Error('La instantánea contiene una vela mal formada.');
    if (entry.closed && !entry.no_trade) rows.push(entry.candle);
  }
  return rows;
}

export function parseMarketHistory(content, context = {}) {
  if (new TextEncoder().encode(content).byteLength > MARKET_IMPORT_BYTES) throw new Error('El archivo supera 256 KiB.');
  const text = content.trim();
  if (!text) throw new Error('El archivo está vacío.');
  let rows;
  if (text.startsWith('[') || text.startsWith('{')) {
    let json;
    try { json = JSON.parse(text); }
    catch { throw new Error('El archivo JSON no es válido.'); }
    rows = json?.type === 'snapshot' ? snapshotRows(json, context) : Array.isArray(json) ? json : json?.candles;
  } else {
    rows = parseCsv(text);
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MARKET_IMPORT_ROWS) {
    throw new Error(`El histórico debe incluir entre 1 y ${MARKET_IMPORT_ROWS} velas.`);
  }

  const seen = new Set();
  const candles = rows.map((row, index) => {
    const line = index + 1;
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`La vela ${line} no es un objeto.`);
    const time = timeInSeconds(row.time ?? row.timestamp ?? row.date);
    const open = number(row.open), high = number(row.high), low = number(row.low), close = number(row.close);
    if (!Number.isSafeInteger(time) || time <= 0) throw new Error(`La vela ${line} tiene una fecha inválida.`);
    if (![open, high, low, close].every(price => Number.isFinite(price) && price > 0) ||
        high < Math.max(open, close) || low > Math.min(open, close)) {
      throw new Error(`La vela ${line} tiene precios OHLC inconsistentes.`);
    }
    if (seen.has(time)) throw new Error(`La vela ${line} repite una fecha.`);
    seen.add(time);
    const candle = { time, open, high, low, close };
    if (row.volume != null && row.volume !== '') {
      const volume = number(row.volume);
      if (!Number.isFinite(volume) || volume < 0) throw new Error(`La vela ${line} tiene un volumen inválido.`);
      candle.volume = volume;
    }
    return candle;
  });
  return candles.sort((a, b) => a.time - b.time);
}
