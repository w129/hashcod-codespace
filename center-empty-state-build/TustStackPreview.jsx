import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import TustIcon from './TustIcon';

export default function TustStackPreview({ files, bytes, frozen = false }) {
  const reduce = useReducedMotion();
  const cards = files.slice(0, 4).reverse();
  return <>
    <div className="tust-preview">
      <div className="tust-card-stage" aria-hidden="true"><AnimatePresence initial={false}>
        {cards.map((file, index) => <motion.div key={file.id} layout={!reduce} className="tust-card" initial={reduce ? false : { opacity: 0, y: 20, scale: .92 }} animate={{ opacity: 1, y: (cards.length - index - 1) * -16, rotate: reduce ? 0 : (cards.length - index - 1) * -3, scale: 1 - (cards.length - index - 1) * .045 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: -18, scale: .92 }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24 }} style={{ zIndex: index + 1 }}>
          <span className="tust-card-head"><TustIcon /><strong>{file.filename}</strong><span>{file.lang}</span></span><pre><code>{file.code.slice(0, 180) || '// Bloque vacío'}</code></pre>
        </motion.div>)}
      </AnimatePresence>{!files.length && <span className="tust-empty-preview">Selecciona tus bloques</span>}</div>
      <div className="tust-preview-copy"><span className="tust-eyebrow">UNA PILA · UN ENLACE</span><h3>{files.length} {files.length === 1 ? 'bloque, listo' : 'bloques, juntos'}.</h3><p>{frozen ? 'Instantánea del código enviado al crear este enlace.' : 'Revisa el contenido. Solo los bloques marcados se incluirán al crear el enlace público.'}</p><small>{bytes.toLocaleString('es-DO')} / 80.000 bytes</small></div>
    </div>
    <div className="tust-source-list">{files.map(file => <details key={file.id} className="tust-source"><summary><span>{file.filename}</span><small>{file.lang}</small></summary><pre><code>{file.code || ' '}</code></pre></details>)}</div>
  </>;
}
