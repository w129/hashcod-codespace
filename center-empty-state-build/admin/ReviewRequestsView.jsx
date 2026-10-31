import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import ReviewChat from '../ReviewChat';
import { ReviewIcon } from '../ReviewIcons';

// Negocio > Revisar solicitudes: the AI review of tokenization requests (ReviewChat). It used to be a button on every
// account's Hatch; it now lives only here, and /api/hashcod-review answers administrators only (hashcod-review.php).
export default function ReviewRequestsView() {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  return <div className="hadm-grid">
    <motion.section className="hadm-card hadm-review" aria-labelledby="hadm-review-title"
      initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
      <div className="hadm-review-head">
        <span className="hadm-review-mark" aria-hidden="true"><ReviewIcon /></span>
        <div>
          <h2 id="hadm-review-title" className="hadm-review-title">Revisar solicitudes</h2>
          <p className="hadm-note">Revisión con IA de las solicitudes enviadas desde Tokenización: comprobaciones aisladas, chat con el revisor y dictamen firmado.</p>
        </div>
      </div>
      <ul className="hadm-review-points">
        <li>Solo el administrador puede abrir esta revisión; las cuentas ya no ven el botón.</li>
        <li>Usa tu API key de Anthropic con el presupuesto que fijes; la clave se cifra temporalmente y no se guarda.</li>
        <li>Python y JavaScript, hasta 128 KB por archivo.</li>
      </ul>
      <button type="button" className="hadm-review-open" onClick={() => setOpen(true)}>
        <ReviewIcon /><span>Abrir revisión</span>
      </button>
    </motion.section>
    {open && <ReviewChat onClose={() => setOpen(false)} />}
  </div>;
}
