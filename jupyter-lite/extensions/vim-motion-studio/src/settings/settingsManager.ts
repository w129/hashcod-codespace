// Persistence through JupyterLab's setting registry (schema/plugin.json): survives reloads and sessions, nothing else is read.
import type { ISettingRegistry } from '@jupyterlab/settingregistry';
import { DEFAULTS, normalize, type VimSettings } from './defaults';

export class SettingsManager {
  private settings: ISettingRegistry.ISettings | null = null;
  current: VimSettings = { ...DEFAULTS };
  private listeners: Array<(s: VimSettings) => void> = [];

  async load(registry: ISettingRegistry | null, id: string): Promise<void> {
    if (!registry) return;
    try {
      this.settings = await registry.load(id);
      const read = () => { this.current = normalize(this.settings!.composite as Partial<VimSettings>); this.listeners.forEach(l => l(this.current)); };
      this.settings.changed.connect(read);
      read();
    } catch { /* registry unavailable: defaults stay, changes are kept for this session only */ }
  }

  onChange(fn: (s: VimSettings) => void): void { this.listeners.push(fn); }

  get persistent(): boolean { return this.settings !== null; }

  async set<K extends keyof VimSettings>(key: K, value: VimSettings[K]): Promise<void> {
    if (this.settings) await this.settings.set(key, value as never);
    else { this.current = normalize({ ...this.current, [key]: value }); this.listeners.forEach(l => l(this.current)); }
  }

  /** «Restaurar valores por defecto»: removes every user value. */
  async reset(): Promise<void> {
    if (this.settings) {
      for (const k of Object.keys(DEFAULTS) as (keyof VimSettings)[]) await this.settings.remove(k);
    } else { this.current = { ...DEFAULTS }; this.listeners.forEach(l => l(this.current)); }
  }
}
