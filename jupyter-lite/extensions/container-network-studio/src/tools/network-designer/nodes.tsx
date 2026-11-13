// Custom React Flow nodes of the designer, each with its vector drawing (ui/art.ts): containers (isometric container + interfaces
// and their simulated addresses), networks (device bar coloured by driver) and external hosts.
import * as React from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { containerArt, driverColor, externalArt, networkArt } from '../../ui/art';

export interface CNodeData { label: string; sub: string; lines: string[]; state?: 'idle' | 'ok' | 'blocked' | 'unknown'; driver?: string; [k: string]: unknown; }
const Art = ({ svg }: { svg: string }) => <span className="cns-node__art" dangerouslySetInnerHTML={{ __html: svg }} />;

export function ContainerNodeView({ data, selected }: NodeProps) {
  const d = data as CNodeData;
  return <div className={`cns-node cns-node--container${selected ? ' is-selected' : ''}`} data-testid="cns-node-container">
    <Handle type="source" position={Position.Bottom} className="cns-handle" />
    <Art svg={containerArt('#2BC9FF', 54, d.state)} />
    <div className="cns-node__text"><strong>{d.label}</strong><small>{d.sub}</small>{d.lines.map((l, i) => <code key={i}>{l}</code>)}</div>
    <Handle type="target" position={Position.Top} className="cns-handle" />
  </div>;
}

export function NetworkNodeView({ data, selected }: NodeProps) {
  const d = data as CNodeData;
  return <div className={`cns-node cns-node--network${selected ? ' is-selected' : ''}`} style={{ ['--cns-driver' as string]: driverColor(d.driver ?? 'bridge') }} data-testid="cns-node-network">
    <Handle type="target" position={Position.Top} className="cns-handle" />
    <Art svg={networkArt(d.driver ?? 'bridge', 56)} />
    <div className="cns-node__text"><strong>{d.label}</strong><small>{d.sub}</small>{d.lines.map((l, i) => <code key={i}>{l}</code>)}</div>
    <Handle type="source" position={Position.Bottom} className="cns-handle" />
  </div>;
}

export function ExternalNodeView({ data, selected }: NodeProps) {
  const d = data as CNodeData;
  return <div className={`cns-node cns-node--external${selected ? ' is-selected' : ''}`} data-testid="cns-node-external">
    <Handle type="target" position={Position.Top} className="cns-handle" />
    <Art svg={externalArt(40)} />
    <div className="cns-node__text"><strong>{d.label}</strong><small>{d.sub}</small></div>
  </div>;
}

export const nodeTypes = { container: ContainerNodeView, network: NetworkNodeView, external: ExternalNodeView };
