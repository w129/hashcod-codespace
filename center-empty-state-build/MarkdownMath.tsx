import React, { memo, useMemo } from 'react';
import { renderMathMarkup } from './math-safe.js';
import './math-katex.css';
import './markdown-math.css';

export const MathFormula = memo(function MathFormula({ value, displayMode = false }: { value: string; displayMode?: boolean }) {
  const result = useMemo(() => { try { return { html: renderMathMarkup(value, displayMode) }; } catch (error) { return { error: error.message }; } }, [value, displayMode]);
  const Tag = displayMode ? 'div' : 'span';
  if (result.error) return <Tag className="hmdm-invalid" role="status"><span>{result.error}</span> <code>{value}</code></Tag>;
  return <Tag className={`hmdm-formula${displayMode ? ' is-display' : ''}`} data-math-formula="true" dangerouslySetInnerHTML={{ __html: result.html }} />;
});

export function MathLiteral({ value }) {
  return <span className="hmdm-invalid"><span>Fórmula sin componer: límite de tamaño o cantidad.</span> <code>{value}</code></span>;
}
