import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Badge } from './arc/badge/badge';
import { Progress, ProgressIndicator } from './animate-ui/progress';
import './arc/foundation.css';
import './promo-banner.css';

// Franja del Black Friday en el pago de Hashcod Pro (checkout-data.js PROMO). Rojo con todo en blanco.
// Componentes: UI Arc Badge (uiarc.dev, MIT) para la etiqueta y los números de la cuenta atrás, que cambian con su animación
// de texto; Animate UI Progress (animate-ui.com, MIT) para el tiempo que queda de la oferta. Movimiento reducido: sin
// entrada, sin brillo y sin animación de los números.
function parts(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [['días', Math.floor(s / 86400)], ['h', Math.floor(s % 86400 / 3600)], ['min', Math.floor(s % 3600 / 60)], ['s', s % 60]];
}

export default function PromoBanner({ promo }) {
  const reduce = useReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, promo.endsAt - now);
  const total = Math.max(1, promo.endsAt - promo.startsAt);
  const remaining = Math.round(left / total * 100);
  if (left <= 0) return null;
  return <motion.div data-arc="" className="hco-bf" role="note"
    aria-label={`${promo.label}: ${promo.rate * 100}% de descuento en Hashcod Pro hasta el ${promo.until}`}
    initial={reduce ? false : { opacity: 0, y: 8, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ type: 'spring', stiffness: 260, damping: 24 }}>
    {!reduce && <span className="hco-bf-shine" aria-hidden="true" />}
    <div className="hco-bf-top">
      <Badge size="sm" pill className="hco-bf-label">{promo.label}</Badge>
      <span className="hco-bf-until">Hasta el {promo.until}</span>
    </div>
    <div className="hco-bf-main">
      <motion.strong className="hco-bf-rate" initial={reduce ? false : { scale: .6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 18, delay: .08 }}>−{promo.rate * 100}%</motion.strong>
      <div className="hco-bf-copy"><strong>en Hashcod Pro</strong><span>Mensual, anual y RaaS · se aplica solo</span></div>
    </div>
    <div className="hco-bf-clock" aria-label="Tiempo restante">
      {parts(left).map(([unit, value]) => <span key={unit} className="hco-bf-unit">
        <Badge size="lg" className="hco-bf-digit">{String(value).padStart(2, '0')}</Badge><small>{unit}</small>
      </span>)}
    </div>
    <Progress value={remaining} className="hco-bf-progress" aria-label={`Queda el ${remaining}% del tiempo de la oferta`}>
      <ProgressIndicator className="hco-bf-progress-fill" />
    </Progress>
  </motion.div>;
}
