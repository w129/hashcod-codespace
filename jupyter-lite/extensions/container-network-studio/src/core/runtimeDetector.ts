// Which mode the studio is in. LOCAL: design, validation, simulation and export, always available (this is the only mode of the
// hosted JupyterLite at hashcodcodespace.dev/jupyter, which has no Jupyter Server). RUNTIME: only when the optional server
// extension (server/container_network_studio) answers on this Jupyter Server and reports at least one available adapter. Real
// network operations stay disabled unless the server's configuration enables them.
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';

export interface AdapterInfo { name: string; available: boolean; os: string; version: string; capabilities: string[]; permissions: string[]; networks: { name: string; driver: string; subnets: string[] }[]; operations: string[]; errors: string[]; }
export interface RuntimeStatus { mode: 'local' | 'runtime'; server: boolean; realOperationsEnabled: boolean; adapters: AdapterInfo[]; reason: string; checkedAt: string; }

export function isJupyterLite(): boolean { return PageConfig.getOption('appName') === 'JupyterLite' || !!PageConfig.getOption('litePluginSettings') || PageConfig.getOption('notebookPage') === 'lab' && !PageConfig.getOption('token') && location.pathname.includes('/jupyter/'); }

export async function detectRuntime(timeoutMs = 2500): Promise<RuntimeStatus> {
  const checkedAt = new Date().toISOString();
  const local = (reason: string): RuntimeStatus => ({ mode: 'local', server: false, realOperationsEnabled: false, adapters: [], reason, checkedAt });
  if (PageConfig.getOption('appName') === 'JupyterLite') return local('JupyterLite en el navegador: no hay Jupyter Server ni runtime de contenedores. Modo local (diseño, validación, simulación y exportación).');
  const settings = ServerConnection.makeSettings();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await ServerConnection.makeRequest(URLExt.join(settings.baseUrl, 'cns', 'api', 'runtime'), { signal: ctrl.signal }, settings);
    if (r.status === 404) return local('La extensión de servidor de Container Network Studio no está instalada en este Jupyter Server.');
    if (!r.ok) return local(`El servidor respondió ${r.status} al consultar el runtime.`);
    const d = await r.json() as Omit<RuntimeStatus, 'mode' | 'server' | 'checkedAt'>;
    const any = (d.adapters ?? []).some(a => a.available);
    return { mode: any ? 'runtime' : 'local', server: true, realOperationsEnabled: !!d.realOperationsEnabled, adapters: d.adapters ?? [], reason: any ? 'Runtime disponible mediante la extensión de servidor.' : 'La extensión de servidor responde, pero ningún adaptador encontró un runtime compatible.', checkedAt };
  } catch (e) {
    return local(ctrl.signal.aborted ? 'El servidor no respondió a tiempo: modo local.' : `No se pudo consultar el servidor: ${(e as Error).message}`);
  } finally { clearTimeout(timer); }
}
void PageConfig; void URLExt;
