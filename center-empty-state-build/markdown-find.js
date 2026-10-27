export function findMarkdownMatches(text, query, caseSensitive = false, limit = 2000) {
  if (typeof text !== 'string' || typeof query !== 'string' || !query || query.length > 200) return { matches: [], truncated: false };
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, caseSensitive ? 'gu' : 'giu');
  const matches = []; let found;
  while ((found = pattern.exec(text))) {
    if (matches.length === limit) return { matches, truncated: true };
    matches.push({ start: found.index, end: found.index + found[0].length });
  }
  return { matches, truncated: false };
}

export function markSourceSegments(segments, matches, activeIndex) {
  const result = []; let offset = 0, matchIndex = 0;
  for (const segment of segments) {
    const end = offset + segment.text.length; let position = offset;
    while (matchIndex < matches.length && matches[matchIndex].end <= position) matchIndex++;
    while (position < end) {
      const match = matches[matchIndex];
      const marked = match && match.start <= position && match.end > position;
      const next = marked ? Math.min(end, match.end) : Math.min(end, match?.start ?? end);
      result.push({ text: segment.text.slice(position - offset, next - offset), types: segment.types, match: marked ? matchIndex : -1, active: Boolean(marked && matchIndex === activeIndex) });
      position = next;
      if (match && position >= match.end) matchIndex++;
    }
    offset = end;
  }
  return result;
}
