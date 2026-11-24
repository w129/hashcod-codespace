export function sma(candles, period) {
  const points = [];
  let total = 0;
  for (let i = 0; i < candles.length; i++) {
    total += candles[i].close;
    if (i >= period) total -= candles[i - period].close;
    if (i >= period - 1) points.push({ time: candles[i].time, value: total / period });
  }
  return points;
}

// Wilder's running average and the flat-series convention used by TA-Lib RSI.
export function rsi(candles, period) {
  if (candles.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < candles.length; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    const gain = Math.max(0, delta);
    const loss = Math.max(0, -delta);
    gains = i <= period ? gains + gain : gains * (period - 1) / period + gain;
    losses = i <= period ? losses + loss : losses * (period - 1) / period + loss;
  }
  return gains + losses > 0 ? 100 * gains / (gains + losses) : 0;
}

export function heikinAshi(candles) {
  let previous;
  return candles.map(candle => {
    const close = (candle.open + candle.high + candle.low + candle.close) / 4;
    const open = previous ? (previous.open + previous.close) / 2 : (candle.open + candle.close) / 2;
    previous = { time: candle.time, open, high: Math.max(candle.high, open, close), low: Math.min(candle.low, open, close), close };
    return previous;
  });
}
