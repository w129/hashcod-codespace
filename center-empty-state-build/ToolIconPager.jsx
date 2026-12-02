import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './tool-icon-pager.css';
import MagpieIcon from './MagpieIcon';
import PdfcraftIcon from './PdfcraftIcon';
import WordcraftIcon from './WordcraftIcon';

// Páginas (decisión del dueño, 2026-12-02): 1 PdfCraft y 2 Hashcod Craft (incluido en Hashcod Pro). Magpie y la Biblioteca Markdown
// siguen en el paginador, después de la herramienta pendiente, para no perder su único acceso. `open` es la prop que abre cada una.
const tools = [
  { name: 'PdfCraft', id: 'd5PdfcraftTrigger', open: 'onOpenPdfcraft', expanded: 'pdfcraftOpen', Icon: PdfcraftIcon },
  { name: 'Hashcod Craft', id: 'd5CraftPagerTrigger', open: 'onOpenCraft', expanded: 'craftOpen', Icon: WordcraftIcon },
  { name: 'Nube', pending: true, path: 'M 12 4 C 9.709 4 7.5608125 5.1379062 6.2578125 7.0039062 C 2.7848125 7.1319063 5.9211895e-16 9.997 0 13.5 C 0 17.084 2.916 20 6.5 20 L 12.080078 20 C 12.033078 19.673 12 19.34 12 19 C 12 18.66 12.033078 18.327 12.080078 18 L 6.5 18 C 4.019 18 2 15.981 2 13.5 C 2 11.019 4.019 9 6.5 9 L 7.359375 9.046875 L 7.6679688 8.5136719 C 8.5599687 6.9626719 10.22 6 12 6 C 14.472 6 16.544641 7.7728437 16.931641 10.214844 L 17.082031 11.175781 L 18.181641 11.03125 C 18.286641 11.01725 18.391 11 18.5 11 C 19.631 11 20.627578 11.547812 21.267578 12.382812 C 22.290578 12.733812 23.208078 13.307641 23.955078 14.056641 C 23.731078 11.300641 21.493078 9.1059062 18.705078 9.0039062 C 17.839078 6.0559063 15.149 4 12 4 z M 19 14 C 16.239 14 14 16.239 14 19 C 14 21.761 16.239 24 19 24 C 21.761 24 24 21.761 24 19 C 24 16.239 21.761 14 19 14 z M 18 16 L 20 16 L 20 18 L 22 18 L 22 20 L 20 20 L 20 22 L 18 22 L 18 20 L 16 20 L 16 18 L 18 18 L 18 16 z' },
  { name: 'Magpie', id: 'd5MagpieTrigger', open: 'onOpenMagpie', expanded: 'magpieOpen', Icon: MagpieIcon },
  { name: 'Biblioteca Markdown', id: 'd5MarkdownTrigger', open: 'onOpenMarkdown', expanded: 'markdownOpen', path: 'M8.5 22C4.294 22 2 20.537 2 19.786v-2.327C3.535 18.413 5.835 19 8.5 19c.216 0 .426-.01.637-.018A8.5 8.5 0 0 1 9 17.5c0-.173.016-.342.026-.512q-.258.01-.526.012C4.532 17 2 15.52 2 14.5v-2.041C3.535 13.413 5.835 14 8.5 14c.441 0 .867-.022 1.286-.053a8.5 8.5 0 0 1 1.48-2.211C10.452 11.9 9.525 12 8.5 12 4.532 12 2 10.52 2 9.5V7.459C3.535 8.413 5.835 9 8.5 9s4.965-.588 6.5-1.541v1.916a8.5 8.5 0 0 1 2-.35V4.5C17 1.935 13.346 0 8.5 0S0 1.935 0 4.5v15.286C0 22.553 4.276 24 8.5 24a17.7 17.7 0 0 0 3.209-.29 8.5 8.5 0 0 1-1.471-1.808c-.541.058-1.111.098-1.739.098Zm0-20C12.468 2 15 3.48 15 4.5S12.468 7 8.5 7 2 5.52 2 4.5 4.532 2 8.5 2m9 9a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13m2.5 9h-5.5a1.5 1.5 0 0 1 0-3q.013 0 .025.003c-.008-.084-.025-.166-.025-.253a2.742 2.742 0 0 1 5.387-.739c.038-.002.074-.011.113-.011a2 2 0 1 1 0 4' },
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

export default function ToolIconPager(props) {
  const [{ page, direction }, setSelection] = useState({ page: 1, direction: 1 });
  const reduce = useReducedMotion();
  const tool = tools[page - 1];
  const label = tool.pending ? `${tool.name} · Herramienta pendiente` : `Abrir ${tool.name}`;
  const Icon = tool.Icon;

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
              <button type="button" aria-label={`Página ${index + 1}`} title={item.name} aria-current={page === index + 1 ? 'page' : undefined} onClick={() => selectPage(index + 1)}>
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
            id={tool.id}
            disabled={Boolean(tool.pending)}
            onClick={tool.pending ? undefined : props[tool.open]}
            aria-haspopup={tool.pending ? undefined : 'dialog'}
            aria-expanded={tool.pending ? undefined : Boolean(props[tool.expanded])}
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
            {Icon ? <Icon /> : <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d={tool.path} /></svg>}
          </motion.button>
        </AnimatePresence>
      </div>
      <span className="hashcod-tool-pager__status" role="status">{tool.pending ? `${tool.name} · Herramienta pendiente` : tool.name}</span>
    </div>
  );
}
