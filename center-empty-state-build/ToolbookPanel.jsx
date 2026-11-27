import React, { useEffect, useState } from 'react';
import { Progress } from './animate-ui/progress-radix';
import NotebookIcon from './NotebookIcon';
import DiagramIcon from './DiagramIcon';
import BackendIcon from './BackendIcon';
import DrawdbIcon from './DrawdbIcon';
import PackIcon from './PackIcon';
import PiIcon from './PiIcon';
import BashIcon from './BashIcon';
import BuilderIcon from './BuilderIcon';
import OcrIcon from './OcrIcon';
import WordcraftIcon from './WordcraftIcon';
import AnatomyIcon from './AnatomyIcon';
import OpenCodeIcon from './OpenCodeIcon';
import OpenDesignIcon from './OpenDesignIcon';
import TwinDeskIcon from './TwinDeskIcon';
import AppInstallerIcon from './AppInstallerIcon';
import DesignSystemIcon from './DesignSystemIcon';
import OpenFilmIcon from './OpenFilmIcon';
import HashcodSendIcon from './HashcodSendIcon';
import ServerIcon from './nodes/ServerIcon';
import { warmBash } from './BashTool';
import { warmWordcraft } from './WordcraftTool';
import { useAddons } from './addons-state';
import './toolbook-panel.css';

// Page S1TB of the Toolbook design: a 4-wide matrix of empty circular slots with an inner ring,
// growing extra rows as more tools are built.
// The Toolbook starts empty and grows with the tools built for the project.
const SLOTS = Array.from({ length: 20 }, (_, i) => `${Math.floor(i / 4) + 1}-${(i % 4) + 1}`);

export const TOOLBOOK_EVENT = 'hashcod:toolbook-slots';

// RaaS pay-per-use: US$0.67 per real Toolbook action, recorded only when the click actually opens a
// tool (the caller passes `toolsActive`) — a click that only shows the "Pro required" prompt never
// counts. Fire-and-forget: a failed request just means that one click isn't billed, nothing breaks.
function recordBillableClick(button) {
  fetch('/api/platform-raas', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ button }),
  }).then(response => { if (response.ok) window.dispatchEvent(new CustomEvent('hashcod:raas-recorded', { detail: { button } })); })   // la bitácora diaria lo muestra al momento
    .catch(() => { /* this click's cost is simply not recorded */ });
}

// Tools built into the Toolbook: they fill their slot themselves and open on click through `event`.
export const TOOLS = {
  '1-1': { label: 'Cuaderno de IA', Icon: NotebookIcon, event: 'hashcod:notebook-open' },
  '1-2': { label: 'Diagramas', Icon: DiagramIcon, event: 'hashcod:diagrams-open' },
  '1-3': { label: 'Backend', Icon: BackendIcon, event: 'hashcod:backend-open' },
  '1-4': { label: 'drawDB', Icon: DrawdbIcon, event: 'hashcod:drawdb-open' },
  '2-1': { label: 'Empaquetador', Icon: PackIcon, event: 'hashcod:pack-open' },
  '2-2': { label: 'Espacio de agentes', Icon: PiIcon, event: 'hashcod:pi-open' },
  '2-3': { label: 'Hashcod Bash', Icon: BashIcon, event: 'hashcod:bash-open', warm: warmBash },
  '2-4': { label: 'Constructor visual', Icon: BuilderIcon, event: 'hashcod:builder-open' },
  '3-1': { label: 'Escáner OCR', Icon: OcrIcon, event: 'hashcod:ocr-open' },
  '3-2': { label: 'Hashcod Craft', Icon: WordcraftIcon, event: 'hashcod:wordcraft-open', warm: warmWordcraft, addon: 'craft' },   // sold apart: only when assigned
  '3-3': { label: 'Anatomy', Icon: AnatomyIcon, event: 'hashcod:anatomy-open' },
  '3-4': { label: 'OpenCode', Icon: OpenCodeIcon, event: 'hashcod:opencode-open', warm: warmBash },
  '4-1': { label: 'OpenDesign', Icon: OpenDesignIcon, event: 'hashcod:open-design-open' },
  '4-2': { label: 'TwinDesk', Icon: TwinDeskIcon, event: 'hashcod:twindesk-open' },
  '4-3': { label: 'Instalador APK', Icon: AppInstallerIcon, event: 'hashcod:app-installer-open' },
  '4-4': { label: 'Sistema de Diseño', Icon: DesignSystemIcon, event: 'hashcod:design-system-open' },
  '5-1': { label: 'OpenFilm Studio', Icon: OpenFilmIcon, event: 'hashcod:openfilm-open' },
  '5-2': { label: 'Enviar archivos', Icon: HashcodSendIcon, event: 'hashcod:send-open' },
  '5-3': { label: 'Mis servidores', Icon: ServerIcon, event: 'hashcod:nodes-open' },
};

// Tools register the slots they occupy with `HashcodToolbook.setFilled(['1-1', ...])` (or by dispatching
// TOOLBOOK_EVENT with { filled }). Unknown ids are ignored; the progress bar below follows the result.
function validSlots(list) {
  return Array.isArray(list) ? SLOTS.filter(id => list.includes(id)) : [];
}

function useToolbookFilled() {
  const [filled, setFilled] = useState([]);
  useEffect(() => {
    const apply = event => setFilled(validSlots(event.detail?.filled));
    window.addEventListener(TOOLBOOK_EVENT, apply);
    window.HashcodToolbook = Object.freeze({
      slots: SLOTS,
      setFilled: list => window.dispatchEvent(new CustomEvent(TOOLBOOK_EVENT, { detail: { filled: list } })),
    });
    return () => window.removeEventListener(TOOLBOOK_EVENT, apply);
  }, []);
  return filled;
}

// Decorative nodes/crosses of the abstract background (percent coordinates).
const NODES = [[8, 6], [26, 12], [52, 5], [78, 9], [92, 18], [6, 40], [36, 33], [64, 46], [90, 38], [14, 72], [31, 80], [58, 92], [84, 87], [95, 68], [47, 62]];

function Bracket({ corner }) {
  return <span className={`htb-bracket htb-bracket--${corner}`} aria-hidden="true" />;
}

export default function ToolbookPanel({ toolsActive = false }) {
  const external = useToolbookFilled();
  const addons = useAddons();
  // a tool sold apart (`addon`) only takes its slot on accounts an administrator assigned it to; otherwise the slot stays empty
  const shown = id => TOOLS[id] && (!TOOLS[id].addon || addons.includes(TOOLS[id].addon)) ? TOOLS[id] : null;
  const filled = SLOTS.filter(id => shown(id) || external.includes(id));
  const percent = Math.round((filled.length / SLOTS.length) * 100);
  return (
    <section className="htb-panel" aria-labelledby="htb-title">
      <header className="htb-head">
        <h2 id="htb-title">Toolbook</h2>
        <span className="htb-chip" aria-label="Página S1TB">S1TB</span>
      </header>
      <div className="htb-board">
        <svg className="htb-bg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <g stroke="currentColor" strokeWidth=".25" fill="none" vectorEffect="non-scaling-stroke">
            <path d="M0 0 32 21M62 0 98 25M0 52 40 82M70 100 100 74M10 52 60 20" />
            {NODES.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r=".9" />)}
            {NODES.slice(0, 8).map(([x, y]) => <path key={`c${x}-${y}`} d={`M${x + 2} ${y + 3}h2M${x + 3} ${y + 2}v2`} />)}
          </g>
        </svg>
        <Bracket corner="tl" /><Bracket corner="tr" /><Bracket corner="bl" /><Bracket corner="br" />
        <ul className="htb-grid" role="list">
          {SLOTS.map(id => {
            const tool = shown(id);
            const state = filled.includes(id) ? 'true' : 'false';
            return <li key={id}>{tool
              ? <button type="button" className="htb-slot htb-slot--tool" data-slot={id} data-filled={state} aria-label={`Abrir ${tool.label}`} title={tool.label}
                onPointerEnter={tool.warm} onFocus={tool.warm} onTouchStart={tool.warm}
                onClick={() => { if (toolsActive) recordBillableClick(id); window.dispatchEvent(new CustomEvent(tool.event)); }}><span className="htb-ring"><tool.Icon /></span></button>
              : <span className="htb-slot" data-slot={id} data-filled={state}><span className="htb-ring" /></span>}</li>;
          })}
        </ul>
      </div>
      <Progress value={percent} className="w-full" aria-label="Avance de la Toolbook" />
      <p className="htb-caption" role="status">{filled.length === 0 ? 'Tu Toolbook está vacía y crece con las herramientas desarrolladas para tu proyecto.' : `Toolbook ${filled.length}/${SLOTS.length} · ${percent} %`}</p>
    </section>
  );
}

