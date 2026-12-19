import { recordToolUse } from './raas-client.js';
import React from 'react';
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
import ToolDock from './tooldock/ToolDock';
import './toolbook-panel.css';

// La Toolbook es una tooldock (docs/TOOLDOCK.md, tooldock/ToolDock.jsx): los repositorios de GitHub y los bloques de código de cada
// cuenta, guardados en el servidor, y un botón «Herramientas» con las herramientas de la plataforma (las de abajo, que no cambian).
// RaaS: cada herramienta abierta de verdad se cobra con su precio (raas-client.js → platform-raas-lib.php). Solo cuando el clic
// abre la herramienta (`toolsActive`): un clic que solo muestra «Pro required» nunca cuenta.
// Las herramientas del botón «Herramientas» de la dock: cada una abre con su `event` (el id «fila-columna» es el de la antigua cuadrícula).
export const TOOLS: Record<string, { label: string; Icon: React.ComponentType<any>; event: string; warm?: () => void; addon?: string }> = {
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

export default function ToolbookPanel({ toolsActive = false }) {
  const addons = useAddons();
  // una herramienta que se vende aparte (`addon`) solo aparece en las cuentas a las que un administrador se la asignó
  const tools = Object.entries(TOOLS).filter(([, t]) => !t.addon || addons.includes(t.addon)).map(([id, t]) => ({ id, ...t }));
  const open = tool => { if (toolsActive) recordToolUse(tool.id); window.dispatchEvent(new CustomEvent(tool.event)); };
  return (
    <section className="htb-panel" aria-labelledby="htb-title">
      <header className="htb-head">
        <h2 id="htb-title">Gitbook</h2>
        <span className="htb-chip">Tooldock</span>
      </header>
      <ToolDock tools={tools} onTool={open} />
    </section>
  );
}
