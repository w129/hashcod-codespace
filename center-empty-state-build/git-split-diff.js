/* Browser adaptation of the unified-hunk alignment in banga/git-split-diffs
 * src/iterSideBySideDiffs.ts, MIT Copyright (c) 2021 Shrey Banga.
 * Terminal/ANSI, Git execution and Shiki dependencies are intentionally absent.
 * See control-ui/GIT-SPLIT-DIFFS-LICENSE and HIGHLIGHTING-UPSTREAM.md.
 */
const MAX_DIFF_BYTES = 64 * 1024;
const MAX_DIFF_LINES = 1000;

export function inlineDiffParts(before, after) {
  // Bounded browser-only word emphasis; the original terminal renderer uses diffWords.
  if (before === null || after === null || before.length + after.length > 2048) return null;
  const beforePoints = Array.from(before), afterPoints = Array.from(after);
  let start = 0, end = 0;
  while (start < beforePoints.length && start < afterPoints.length && beforePoints[start] === afterPoints[start]) start++;
  while (end < beforePoints.length - start && end < afterPoints.length - start && beforePoints[beforePoints.length - 1 - end] === afterPoints[afterPoints.length - 1 - end]) end++;
  const split = points => [{ text: points.slice(0, start).join(''), changed: false }, { text: points.slice(start, points.length - end).join(''), changed: true }, { text: end ? points.slice(-end).join('') : '', changed: false }].filter(part => part.text);
  return { before: split(beforePoints), after: split(afterPoints) };
}

export function splitUnifiedDiff(content) {
  if (typeof content !== 'string' || content.length > MAX_DIFF_BYTES || new TextEncoder().encode(content).length > MAX_DIFF_BYTES) return null;
  const lines = content.split(/\r\n|\n|\r/);
  if (lines.length > MAX_DIFF_LINES) return null;
  const rows = [], left = [], right = [];
  let leftNumber = 1, rightNumber = 1, inHunk = false;
  function flush() {
    // Original unified-hunk rule: pad deletions/insertions to equal lengths at context boundaries.
    while (left.length < right.length) left.push(null);
    while (right.length < left.length) right.push(null);
    for (let index = 0; index < left.length; index++) {
      const before = left[index], after = right[index];
      rows.push({ type: 'change', before, after, beforeNumber: before === null ? null : leftNumber++, afterNumber: after === null ? null : rightNumber++, inline: inlineDiffParts(before, after) });
    }
    left.length = 0; right.length = 0;
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (index === lines.length - 1 && line === '') continue;
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) { flush(); inHunk = true; leftNumber = Number(header[1]); rightNumber = Number(header[2]); rows.push({ type: 'meta', text: line }); continue; }
    if (line.startsWith('diff ')) { flush(); inHunk = false; rows.push({ type: 'meta', text: line }); continue; }
    if ((!inHunk && (line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ '))) || line.startsWith('\\') || line.startsWith('@@')) { flush(); rows.push({ type: 'meta', text: line }); continue; }
    if (line.startsWith('-')) { inHunk = true; left.push(line.slice(1)); }
    else if (line.startsWith('+')) { inHunk = true; right.push(line.slice(1)); }
    else { flush(); const text = line.startsWith(' ') ? line.slice(1) : line; rows.push({ type: 'context', before: text, after: text, beforeNumber: leftNumber++, afterNumber: rightNumber++ }); }
  }
  flush();
  return rows;
}
