// Settings of Go Dev Studio (schema/plugin.json), read once and kept current.
import type { ISettingRegistry } from '@jupyterlab/settingregistry';

export interface Settings { inspectOnType: boolean; inspectDelay: number; maxCompletionItems: number; testHistory: number; }
export const defaults: Settings = { inspectOnType: true, inspectDelay: 900, maxCompletionItems: 80, testHistory: 20 };
export const current: Settings = { ...defaults };

export function bindSettings(registry: ISettingRegistry | null, id: string): void {
  if (!registry) return;
  registry.load(id).then(s => {
    const read = () => {
      const c = s.composite as Partial<Settings>;
      Object.assign(current, defaults, c);
    };
    read();
    s.changed.connect(read);
  }).catch(() => undefined);
}
