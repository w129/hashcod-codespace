// Diferencias por líneas (algoritmo de Myers, O(ND)) para revisar los cambios que propone el agente antes de aprobarlos, como en
// AI Diff Review de KokonutUI. Devuelve las líneas con su tipo y los bloques con 3 líneas de contexto.

export function lineDiff(before, after) {
  const a = before === '' ? [] : before.split('\n'), b = after === '' ? [] : after.split('\n');
  const n = a.length, m = b.length, max = n + m;
  if (max === 0) return [];
  // Archivos enormes y totalmente distintos: sin recorrer todo, se muestra como «todo cambió».
  if (max > 20000) return [...a.map(text => ({ type: '-', text })), ...b.map(text => ({ type: '+', text }))];
  const off = max, v = new Int32Array(2 * max + 2), trace = [];
  let done = false;
  for (let d = 0; d <= max && !done; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { done = true; break; }
    }
  }
  // Se reconstruye el camino desde el final.
  const out = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vv = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1]) ? k + 1 : k - 1;
    const prevX = vv[off + prevK], prevY = prevX - prevK;
    while (x > prevX && y > prevY) { out.push({ type: ' ', text: a[x - 1] }); x--; y--; }
    if (d > 0) {
      if (x === prevX) { out.push({ type: '+', text: b[y - 1] }); y--; }
      else { out.push({ type: '-', text: a[x - 1] }); x--; }
    }
  }
  return out.reverse();
}

/** Bloques con contexto: [{lines:[{type,text,old,new}]}], más los totales de líneas añadidas y quitadas. */
export function hunks(before, after, context = 3) {
  const lines = lineDiff(before, after);
  let o = 1, nn = 1;
  const numbered = lines.map(l => {
    const row = { ...l, old: l.type === '+' ? null : o, new: l.type === '-' ? null : nn };
    if (l.type !== '+') o++;
    if (l.type !== '-') nn++;
    return row;
  });
  const keep = new Array(numbered.length).fill(false);
  numbered.forEach((l, i) => { if (l.type !== ' ') for (let j = Math.max(0, i - context); j <= Math.min(numbered.length - 1, i + context); j++) keep[j] = true; });
  const blocks = [];
  let cur = null;
  numbered.forEach((l, i) => {
    if (!keep[i]) { cur = null; return; }
    if (!cur) { cur = { lines: [] }; blocks.push(cur); }
    cur.lines.push(l);
  });
  return { blocks, added: lines.filter(l => l.type === '+').length, removed: lines.filter(l => l.type === '-').length };
}
