import React, { useMemo } from 'react';
import { diffLines, diffStats } from './hatch-diff';
import './diff-viewer.css';

// A small, functional port of the shadcn-registry DiffViewer: oldCode/newCode/oldTitle/newTitle in,
// a real line-by-line diff out — additions in green, removals in red, unchanged lines in between, each
// with its own old/new line number gutter, not a static code dump.
export function DiffViewer({ oldCode, newCode, oldTitle, newTitle, className = '' }) {
  const rows = useMemo(() => diffLines(oldCode, newCode), [oldCode, newCode]);
  const stats = useMemo(() => diffStats(rows), [rows]);
  const sameTitle = oldTitle === newTitle;

  return (
    <div className={`hdv-shell ${className}`.trim()}>
      <div className="hdv-header">
        <div className="hdv-titles">
          {sameTitle ? (
            <span className="hdv-title">{newTitle}</span>
          ) : (
            <>
              <span className="hdv-title hdv-title--old">{oldTitle}</span>
              <svg className="hdv-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              <span className="hdv-title hdv-title--new">{newTitle}</span>
            </>
          )}
        </div>
        <div className="hdv-stats">
          {stats.added > 0 && <span className="hdv-stat hdv-stat--add">+{stats.added}</span>}
          {stats.removed > 0 && <span className="hdv-stat hdv-stat--remove">-{stats.removed}</span>}
          {stats.added === 0 && stats.removed === 0 && <span className="hdv-stat hdv-stat--same">Sin cambios</span>}
        </div>
      </div>
      <pre className="hdv-body"><code>
        {rows.map((row, index) => (
          <div className={`hdv-line hdv-line--${row.type}`} key={index}>
            <span className="hdv-gutter hdv-gutter--old">{row.oldLine ?? ''}</span>
            <span className="hdv-gutter hdv-gutter--new">{row.newLine ?? ''}</span>
            <span className="hdv-marker">{row.type === 'add' ? '+' : row.type === 'remove' ? '-' : ' '}</span>
            <span className="hdv-text">{row.text.length ? row.text : ' '}</span>
          </div>
        ))}
      </code></pre>
    </div>
  );
}

export default DiffViewer;
