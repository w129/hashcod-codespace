// User settings (schema/plugin.json). Read once and kept in sync; tools read `settings.current`.
import type { ISettingRegistry } from '@jupyterlab/settingregistry';
export interface CnsSettings { projectFolder: string; defaultCniVersion: string; monitorIntervalMs: number; monitorMaxSamples: number; registerVimCommands: boolean; }
export const DEFAULTS: CnsSettings = { projectFolder: 'redes', defaultCniVersion: '1.0.0', monitorIntervalMs: 2000, monitorMaxSamples: 600, registerVimCommands: true };
export const PLUGIN_ID = '@hashcod/container-network-studio:plugin';
export class SettingsStore {
  current: CnsSettings = { ...DEFAULTS };
  async connect(registry: ISettingRegistry | null): Promise<void> {
    if (!registry) return;
    try {
      const s = await registry.load(PLUGIN_ID);
      const read = () => { this.current = { ...DEFAULTS, ...(s.composite as Partial<CnsSettings>) }; this.current.projectFolder = safeFolder(this.current.projectFolder); };
      read(); s.changed.connect(read);
    } catch { /* defaults */ }
  }
}
/** A folder of the file browser: relative, no "..", no leading slash. */
export function safeFolder(p: string): string { const t = String(p || '').trim().replace(/^\/+|\/+$/g, ''); return !t || t.split('/').some(x => x === '..' || x === '.') ? 'redes' : t; }
