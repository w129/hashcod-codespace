import { useState } from 'react';
import type React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './tool-icon-pager.css';
import PdfcraftIcon from './PdfcraftIcon';
import WordcraftIcon from './WordcraftIcon';
import CrsmIcon from './CrsmIcon';
import NinjaTraderIcon from './NinjaTraderIcon';

// Páginas (decisión del dueño, 2026-12-18): 1 CRSM (página de la plataforma en /CRSM/ipv6/…), 2 NinjaTrader 8 y 3 Hashcod Craft
// (antes en la 2). PdfCraft, que era la 1, pasa a la 4 para no quitar la herramienta. `href` abre una página del sitio; `open` es la
// prop que abre un diálogo; `pending` deja una página sin herramienta.
interface PagerTool {
  name: string;
  id: string;
  Icon: React.ComponentType;
  href?: string;
  open?: string;
  expanded?: string;
  pending?: boolean;
  path?: string;
}

const tools: PagerTool[] = [
  { name: 'CRSM', id: 'd5CrsmPagerLink', href: '/CRSM/ipv6/fddd:e905:1a9c:93c4:a952:a7e:cfa0:5c5b', Icon: CrsmIcon },
  { name: 'NinjaTrader 8', id: 'd5NinjaTraderPagerLink', href: '/ninjatrader8', Icon: NinjaTraderIcon },
  { name: 'Hashcod Craft', id: 'd5CraftPagerTrigger', open: 'onOpenCraft', expanded: 'craftOpen', Icon: WordcraftIcon },
  { name: 'PdfCraft', id: 'd5PdfcraftTrigger', open: 'onOpenPdfcraft', expanded: 'pdfcraftOpen', Icon: PdfcraftIcon },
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

export default function ToolIconPager(props: Record<string, any>) {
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
          {tool.href ? (
            <motion.a
              key={page}
              id={tool.id}
              href={tool.href}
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
              <Icon />
            </motion.a>
          ) : (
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
          )}
        </AnimatePresence>
      </div>
      <span className="hashcod-tool-pager__status" role="status">{tool.pending ? `${tool.name} · Herramienta pendiente` : tool.name}</span>
    </div>
  );
}
