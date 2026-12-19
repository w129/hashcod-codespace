import React, { useEffect, useRef } from 'react';
import { findMarkdownMatches } from './markdown-find.js';

export default function MarkdownPreviewFind({ children, query, caseSensitive, content, className, style }) {
  const root = useRef(null);
  useEffect(() => {
    if (!root.current || !globalThis.CSS?.highlights || !globalThis.Highlight) return;
    const names = ['hashcod-md-find'];
    function paint() {
      CSS.highlights.delete(names[0]);
      if (!query || !root.current) return;
      const walker = document.createTreeWalker(root.current, NodeFilter.SHOW_TEXT, { acceptNode: node => node.parentElement?.closest('button,script,style,[aria-hidden="true"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
      const nodes = []; let text = '', node, previousBlock;
      while ((node = walker.nextNode())) { if (!node.textContent) continue; const block = node.parentElement?.closest('p,pre,li,h1,h2,h3,h4,h5,h6,td,th,blockquote'); if (nodes.length && block !== previousBlock) text += '\n'; nodes.push({ node, start: text.length }); text += node.textContent; previousBlock = block; }
      function nodeAt(position) { let low = 0, high = nodes.length - 1, index = -1; while (low <= high) { const middle = (low + high) >> 1; if (nodes[middle].start <= position) { index = middle; low = middle + 1; } else high = middle - 1; } return nodes[index]; }
      const ranges = findMarkdownMatches(text, query, caseSensitive).matches.map(match => {
        const first = nodeAt(match.start), last = nodeAt(match.end - 1);
        if (!first || !last) return null;
        const range = new Range(); range.setStart(first.node, match.start - first.start); range.setEnd(last.node, match.end - last.start); return range;
      }).filter(Boolean);
      CSS.highlights.set(names[0], new Highlight(...ranges));
    }
    paint();
    const observer = new MutationObserver(paint); observer.observe(root.current, { subtree: true, childList: true, characterData: true });
    return () => { observer.disconnect(); CSS.highlights.delete(names[0]); };
  }, [query, caseSensitive, content]);
  return <div ref={root} className={className} style={style}>{children}</div>;
}
