// Go Dev Studio for the Hashcod Codespace JupyterLab: eight Go tools that run entirely in the browser.
// Engines (Go compiled to WebAssembly, served from <jupyter>/godev/): the analysis engine (go/types, go vet analyzers, gofmt,
// golang.org/x/mod, the checksum database client) and the Yaegi interpreter (run, test, debug). See README.md.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ICompletionProviderManager } from '@jupyterlab/completer';
import { IDocumentManager } from '@jupyterlab/docmanager';
import { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { IEditorTracker } from '@jupyterlab/fileeditor';
import { ILauncher } from '@jupyterlab/launcher';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { AnalysisClient } from './shared/apiClient';
import { initDiagnostics } from './shared/notifications';
import { bindSettings } from './shared/settings';
import { watchGoEditors, type ToolContext } from './shared/workspace';
import { registerCommands } from './launcher/registerCommands';
import { registerLauncher } from './launcher/registerLauncher';
import { GoCompletionProvider } from './tools/completion/provider';

const PLUGIN_ID = '@hashcod/go-dev-studio:plugin';

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Go Dev Studio: ocho herramientas de Go en el navegador',
  autoStart: true,
  requires: [IDocumentManager, IDefaultFileBrowser, IEditorTracker],
  optional: [ILauncher, ICompletionProviderManager, ISettingRegistry],
  activate: (app: JupyterFrontEnd, docManager: IDocumentManager, browser: IDefaultFileBrowser, editors: IEditorTracker,
    launcher: ILauncher | null, completion: ICompletionProviderManager | null, settings: ISettingRegistry | null): void => {
    const ctx: ToolContext = { app, docManager, browser, editors, analysis: new AnalysisClient(), contents: app.serviceManager.contents };
    initDiagnostics(ctx.contents);
    bindSettings(settings, PLUGIN_ID);
    watchGoEditors(ctx);
    registerCommands(ctx);
    registerLauncher(app, launcher);
    if (completion) completion.registerProvider(new GoCompletionProvider(ctx, completion));
    // Warm the analysis engine in the background the first time a Go file is opened, so the first completion is fast.
    editors.widgetAdded.connect((_, w) => { if (w.context.path.endsWith('.go')) void ctx.analysis.start().catch(() => undefined); });
  },
};

export default plugin;
