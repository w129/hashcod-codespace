// Line-based diff (classic LCS), shared by the in-app DiffViewer preview and ported to PHP for the
// public share page (hatch-diff-lib.php), so both render the same algorithm's output.
export function diffLines(oldText, newText) {
  const oldLines = (oldText ?? '').split('\n');
  const newLines = (newText ?? '').split('\n');
  const n = oldLines.length;
  const m = newLines.length;

  // Guard against the O(n*m) table blowing up on huge pastes: fall back to a plain whole-block diff.
  if (n * m > 4000000) {
    const result = [];
    let oldLineNo = 1, newLineNo = 1;
    for (const line of oldLines) result.push({ type: 'remove', text: line, oldLine: oldLineNo++, newLine: null });
    for (const line of newLines) result.push({ type: 'add', text: line, oldLine: null, newLine: newLineNo++ });
    return result;
  }

  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const result = [];
  let i = 0, j = 0, oldLineNo = 1, newLineNo = 1;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      result.push({ type: 'unchanged', text: oldLines[i], oldLine: oldLineNo++, newLine: newLineNo++ });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'remove', text: oldLines[i], oldLine: oldLineNo++, newLine: null });
      i++;
    } else {
      result.push({ type: 'add', text: newLines[j], oldLine: null, newLine: newLineNo++ });
      j++;
    }
  }
  while (i < n) { result.push({ type: 'remove', text: oldLines[i], oldLine: oldLineNo++, newLine: null }); i++; }
  while (j < m) { result.push({ type: 'add', text: newLines[j], oldLine: null, newLine: newLineNo++ }); j++; }
  return result;
}

export function diffStats(rows) {
  let added = 0, removed = 0;
  for (const row of rows) { if (row.type === 'add') added++; else if (row.type === 'remove') removed++; }
  return { added, removed, unchanged: rows.length - added - removed };
}
