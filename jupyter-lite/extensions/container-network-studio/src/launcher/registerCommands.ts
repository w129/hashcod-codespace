// The eight commands of Container Network Studio (app.commands.addCommand). Each opens its tool in the main area — created on
// first use, reused afterwards; later tools open as tabs beside the first so nothing gets squeezed. Tools are loaded lazily.
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { LabIcon } from '@jupyterlab/ui-components';
import type { Widget } from '@lumino/widgets';
import type { Studio } from '../shared/workspace';
import { icons } from './registerIcons';

export interface ToolCommand { id: string; label: string; caption: string; icon: LabIcon; vim: string; make: (s: Studio) => Promise<Widget>; }

export const TOOLS: ToolCommand[] = [
  { id: 'cns:designer', label: 'Network Designer', caption: 'Diseñar topologías de contenedores y redes', icon: icons.designer, vim: 'CniDesigner', make: async s => new (await import('../tools/network-designer')).NetworkDesignerPanel(s) },
  { id: 'cns:ip', label: 'IP Address Manager', caption: 'Subredes IPv4/IPv6, rangos, gateways y reservas', icon: icons.ipManager, vim: 'CniIP', make: async s => new (await import('../tools/ip-manager')).IpManagerPanel(s) },
  { id: 'cns:firewall', label: 'Firewall Rules Studio', caption: 'Reglas de acceso, contradicciones y pruebas de tráfico', icon: icons.firewall, vim: 'CniFirewall', make: async s => new (await import('../tools/firewall-studio')).FirewallStudioPanel(s) },
  { id: 'cns:monitor', label: 'Network Monitor', caption: 'Interfaces, tráfico, ancho de banda y eventos', icon: icons.monitor, vim: 'CniMonitor', make: async s => new (await import('../tools/network-monitor')).NetworkMonitorPanel(s) },
  { id: 'cns:cni', label: 'CNI Configuration Editor', caption: 'Crear, validar, comparar e importar configuraciones CNI', icon: icons.cniEditor, vim: 'CniConfig', make: async s => new (await import('../tools/cni-editor')).CniEditorPanel(s) },
  { id: 'cns:simulator', label: 'Network Simulator', caption: 'Simular IP, rutas, políticas y puertos sin Docker', icon: icons.simulator, vim: 'CniSimulate', make: async s => new (await import('../tools/network-simulator')).NetworkSimulatorPanel(s) },
  { id: 'cns:inspector', label: 'Container Connectivity Inspector', caption: 'Por qué un contenedor llega o no a otro', icon: icons.inspector, vim: 'CniInspect', make: async s => new (await import('../tools/connectivity-inspector')).ConnectivityInspectorPanel(s) },
  { id: 'cns:diagnostics', label: 'Network Diagnostics Center', caption: 'Diagnósticos, historial e informes', icon: icons.diagnostics, vim: 'CniDiagnostics', make: async s => new (await import('../tools/diagnostics-center')).DiagnosticsCenterPanel(s) },
];

export function registerCommands(studio: Studio): Map<string, MainAreaWidget<Widget>> {
  const app = studio.app;
  const open = new Map<string, MainAreaWidget<Widget>>();
  for (const t of TOOLS) {
    app.commands.addCommand(t.id, {
      label: t.label, caption: t.caption, icon: t.icon,
      execute: async () => {
        let w = open.get(t.id);
        if (!w || w.isDisposed) {
          const content = await t.make(studio);
          w = new MainAreaWidget({ content });
          w.id = `${content.id}-area`;
          w.title.label = t.label; w.title.icon = t.icon; w.title.caption = t.caption; w.title.closable = true;
          w.addClass('cns-area');
          open.set(t.id, w);
        }
        if (!w.isAttached) {
          const sibling = [...open.values()].find(o => o !== w && o.isAttached && !o.isDisposed);
          app.shell.add(w, 'main', sibling ? { ref: sibling.id, mode: 'tab-after' } : { mode: 'split-right' });
        }
        app.shell.activateById(w.id);
        return w;
      },
    });
  }
  return open;
}
