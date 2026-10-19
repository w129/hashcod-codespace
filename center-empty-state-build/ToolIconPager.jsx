import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './tool-icon-pager.css';
import MagpieIcon from './MagpieIcon';

const tools = [
  {
    name: 'Magpie',
  },
  {
    name: 'Mapa',
    path: 'M 8.96875 2.9355469 L 3.6289062 5.0703125 C 3.2489062 5.2223125 3 5.5890469 3 5.9980469 L 3 19.998047 C 3 20.705047 3.7140937 21.190734 4.3710938 20.927734 L 10 18.767578 L 10 17.277344 L 10 5.3867188 L 14 6.7207031 L 14 14.998047 L 16 14.998047 L 16 6.6777344 L 19 5.4765625 L 19 13.998047 L 21 13.998047 L 21 3.9980469 C 21 3.2910469 20.285906 2.8073125 19.628906 3.0703125 L 14.96875 4.9355469 L 8.96875 2.9355469 z M 8 5.4765625 L 8 17.320312 L 5 18.521484 L 5 6.6757812 L 8 5.4765625 z M 19 16 L 19 18 L 21.521484 18 L 19 24 L 21.128906 24 L 23.919922 17.478516 L 24 17.205078 L 24 16 L 19 16 z M 14 16.998047 L 14 18.998047 L 12 18.998047 L 12 20.998047 L 14 20.998047 L 14 22.998047 L 16 22.998047 L 16 20.998047 L 18 20.998047 L 18 18.998047 L 16 18.998047 L 16 16.998047 L 14 16.998047 z',
  },
  {
    name: 'Nube',
    path: 'M 12 4 C 9.709 4 7.5608125 5.1379062 6.2578125 7.0039062 C 2.7848125 7.1319063 5.9211895e-16 9.997 0 13.5 C 0 17.084 2.916 20 6.5 20 L 12.080078 20 C 12.033078 19.673 12 19.34 12 19 C 12 18.66 12.033078 18.327 12.080078 18 L 6.5 18 C 4.019 18 2 15.981 2 13.5 C 2 11.019 4.019 9 6.5 9 L 7.359375 9.046875 L 7.6679688 8.5136719 C 8.5599687 6.9626719 10.22 6 12 6 C 14.472 6 16.544641 7.7728437 16.931641 10.214844 L 17.082031 11.175781 L 18.181641 11.03125 C 18.286641 11.01725 18.391 11 18.5 11 C 19.631 11 20.627578 11.547812 21.267578 12.382812 C 22.290578 12.733812 23.208078 13.307641 23.955078 14.056641 C 23.731078 11.300641 21.493078 9.1059062 18.705078 9.0039062 C 17.839078 6.0559063 15.149 4 12 4 z M 19 14 C 16.239 14 14 16.239 14 19 C 14 21.761 16.239 24 19 24 C 21.761 24 24 21.761 24 19 C 24 16.239 21.761 14 19 14 z M 18 16 L 20 16 L 20 18 L 22 18 L 22 20 L 20 20 L 20 22 L 18 22 L 18 20 L 16 20 L 16 18 L 18 18 L 18 16 z',
  },
];

const iconMotion = {
  enter: direction => ({ opacity: 0, x: direction * 10, scale: 0.92, filter: 'blur(3px)' }),
  present: { opacity: 1, x: 0, scale: 1, filter: 'blur(0px)' },
  exit: direction => ({ opacity: 0, x: direction * -10, scale: 0.92, filter: 'blur(3px)' }),
};

function Arrow({ next = false }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={next ? 'm9 5 7 7-7 7' : 'm15 5-7 7 7 7'} />
    </svg>
  );
}

export default function ToolIconPager({ onOpenMagpie, magpieOpen = false }) {
  const [{ page, direction }, setSelection] = useState({ page: 1, direction: 1 });
  const reduce = useReducedMotion();
  const tool = tools[page - 1];
  const label = page === 1 ? 'Abrir Magpie' : `${tool.name} · Herramienta pendiente`;

  function selectPage(next) {
    setSelection(current => {
      const bounded = Math.max(1, Math.min(tools.length, next));
      return bounded === current.page ? current : { page: bounded, direction: bounded > current.page ? 1 : -1 };
    });
  }

  return (
    <div className="hashcod-tool-pager">
      <nav aria-label="Páginas de herramientas" className="hashcod-tool-pager__nav">
        <ul className="hashcod-tool-pager__pages">
          <li>
            <button type="button" className="hashcod-tool-pager__step" aria-label="Anterior" disabled={page === 1} onClick={() => selectPage(page - 1)}>
              <Arrow /><span>Anterior</span>
            </button>
          </li>
          {tools.map((item, index) => (
            <li key={item.name}>
              <button type="button" aria-label={`Página ${index + 1}`} aria-current={page === index + 1 ? 'page' : undefined} onClick={() => selectPage(index + 1)}>
                {index + 1}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="hashcod-tool-pager__step" aria-label="Siguiente" disabled={page === tools.length} onClick={() => selectPage(page + 1)}>
              <span>Siguiente</span><Arrow next />
            </button>
          </li>
        </ul>
      </nav>
      <div className="hashcod-tool-pager__preview" title={label}>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.button
            key={page}
            type="button"
            id={page === 1 ? 'd5MagpieTrigger' : undefined}
            disabled={page !== 1}
            onClick={page === 1 ? onOpenMagpie : undefined}
            aria-haspopup={page === 1 ? 'dialog' : undefined}
            aria-expanded={page === 1 ? magpieOpen : undefined}
            data-tool-page={page}
            className="hashcod-tool-pager__icon"
            aria-label={label}
            custom={direction}
            variants={iconMotion}
            initial={reduce ? false : 'enter'}
            animate="present"
            exit={reduce ? {} : 'exit'}
            transition={reduce ? { duration: 0 } : { duration: 0.16, ease: 'easeOut' }}
          >
            <>{page === 1 ? <MagpieIcon /> : <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d={tool.path} /></svg>}</>
          </motion.button>
        </AnimatePresence>
      </div>
      <span className="hashcod-tool-pager__status" role="status">{page === 1 ? 'Magpie' : `${tool.name} · Herramienta pendiente`}</span>
    </div>
  );
}
