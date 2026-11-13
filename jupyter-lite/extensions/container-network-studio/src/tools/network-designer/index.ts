import * as React from 'react';
import { ReactWidget } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';
import { ToolPanel } from '../../ui/panel';
import type { Studio } from '../../shared/workspace';
import { icons } from '../../launcher/registerIcons';
import { DesignerRoot } from './Designer';

export class NetworkDesignerPanel extends ToolPanel {
  private view: ReactWidget | null = null;
  constructor(studio: Studio) { super(studio, 'cns-network-designer', 'Network Designer', 'Topologías de contenedores, redes, interfaces, VLAN y rutas lógicas, con exportación CNI', icons.designer); this.addClass('cns-panel--wide'); }
  render(): void {
    if (this.view) return;
    this.view = ReactWidget.create(React.createElement(DesignerRoot, { studio: this.studio }));
    Widget.attach(this.view, this.body);
  }
  protected refresh(): void { /* the React view follows the studio itself */ }
  dispose(): void { this.view?.dispose(); super.dispose(); }
}
