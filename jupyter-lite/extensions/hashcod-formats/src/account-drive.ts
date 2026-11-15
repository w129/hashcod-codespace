import { PageConfig } from '@jupyterlab/coreutils';
import { Contents, IDefaultDrive } from '@jupyterlab/services';
import { BrowserStorageDrive } from '@jupyterlite/services';
import localforage from 'localforage';

type Store = 'files' | 'checkpoints' | 'counters';
type Bootstrap = { mode: 'desktop' } | { mode: 'account'; workspace: string };

async function readResponse<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(result?.error || 'No se pudo acceder al almacenamiento de Jupyter MFA.');
  }
  return result as T;
}

class AccountStorage {
  constructor(
    private url: string,
    private workspace: string,
    private store: Store
  ) {}

  private async request<T>(op: string, key?: string, value?: unknown): Promise<T> {
    const response = await fetch(this.url, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Hashcod-Jupyter-Workspace': this.workspace
      },
      body: JSON.stringify({ store: this.store, op, key, value })
    });
    const result = await readResponse<{ value: T }>(response);
    return result.value;
  }

  getItem<T>(key: string): Promise<T | null> {
    return this.request(this.store === 'counters' ? 'next' : 'get', key);
  }

  async setItem<T>(key: string, value: T): Promise<T> {
    // The account counter is incremented atomically by the server on getItem.
    if (this.store !== 'counters') await this.request('put', key, value);
    return value;
  }

  removeItem(key: string): Promise<void> { return this.request('remove', key); }
  clear(): Promise<void> { return this.request('clear'); }
  keys(): Promise<string[]> { return this.request('keys'); }

  async iterate<T, U>(visitor: (value: T, key: string, index: number) => U): Promise<U | undefined> {
    const entries = await this.request<[string, T][]>('list');
    for (let index = 0; index < entries.length; index++) {
      const [key, value] = entries[index];
      const result = visitor(value, key, index + 1);
      if (result !== undefined) return result;
    }
  }
}

let workspaceSession: Promise<Bootstrap> | undefined;

export function jupyterWorkspace(): Promise<Bootstrap> {
  if (!workspaceSession) return Promise.reject(new Error('El espacio de Jupyter MFA aún no está listo.'));
  return workspaceSession;
}

const accountDrive = {
  id: '@hashcod/jupyter-formats:account-drive',
  autoStart: true,
  provides: IDefaultDrive,
  activate: (): Contents.IDrive => {
    const baseUrl = PageConfig.getBaseUrl();
    const url = baseUrl.replace(/\/$/, '') + '/api/account-storage';
    const bootstrap = workspaceSession = fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      .then(readResponse<Bootstrap>);
    // The app can still start if storage is unavailable. Each file operation
    // surfaces the error and never falls back to origin-wide browser storage.
    void bootstrap.catch(() => undefined);

    const storageFacade = {
      createInstance(options: LocalForageOptions) {
        const store = options.storeName as Store;
        const backend = bootstrap.then(session => {
          if (session.mode === 'desktop') return localforage.createInstance(options);
          if (session.mode !== 'account' || !/^[a-f0-9]{64}$/.test(session.workspace)) {
            throw new Error('Workspace de Jupyter MFA no disponible.');
          }
          return new AccountStorage(url, session.workspace, store);
        });
        void backend.catch(() => undefined);
        return {
          getItem: <T>(key: string) => backend.then(db => db.getItem<T>(key)),
          setItem: <T>(key: string, value: T) => backend.then(db => db.setItem(key, value)),
          removeItem: (key: string) => backend.then(db => db.removeItem(key)),
          clear: () => backend.then(db => db.clear()),
          keys: () => backend.then(db => db.keys()),
          iterate: <T, U>(visitor: (value: T, key: string, index: number) => U) =>
            backend.then(db => db.iterate<T, U>(visitor))
        };
      }
    };
    return new BrowserStorageDrive({
      storageName: PageConfig.getOption('contentsStorageName') || 'JupyterLite Storage - ' + baseUrl,
      // BrowserStorageDrive uses createInstance and the six storage methods above.
      localforage: storageFacade as typeof localforage
    });
  }
};

export default accountDrive;
