// The studio's icons as JupyterLab icons: the owner's Container Network Studio icon (top-bar button) and the eight tool icons.
import { LabIcon } from '@jupyterlab/ui-components';
import * as d from './iconData';

export const icons = {
  studio: new LabIcon({ name: 'cns:studio', svgstr: d.containerNetworkStudioSvg }),
  designer: new LabIcon({ name: 'cns:network-designer', svgstr: d.networkDesignerSvg }),
  ipManager: new LabIcon({ name: 'cns:ip-manager', svgstr: d.ipManagerSvg }),
  firewall: new LabIcon({ name: 'cns:firewall-studio', svgstr: d.firewallStudioSvg }),
  monitor: new LabIcon({ name: 'cns:network-monitor', svgstr: d.networkMonitorSvg }),
  cniEditor: new LabIcon({ name: 'cns:cni-editor', svgstr: d.cniEditorSvg }),
  simulator: new LabIcon({ name: 'cns:network-simulator', svgstr: d.networkSimulatorSvg }),
  inspector: new LabIcon({ name: 'cns:connectivity-inspector', svgstr: d.connectivityInspectorSvg }),
  diagnostics: new LabIcon({ name: 'cns:diagnostics-center', svgstr: d.diagnosticsCenterSvg }),
};
