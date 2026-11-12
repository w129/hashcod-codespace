// Compatibility: the extension needs JupyterLab 4's CodeMirror 6, shared as singletons (@codemirror/view, @codemirror/state).
// The version reported by the page is JupyterLab's in JupyterLab and JupyterLite's (0.x) in JupyterLite, so it is only shown,
// never used to switch Vim off; the real requirement — IEditorExtensionRegistry — is enforced by the plugin's «requires».
import { PageConfig } from '@jupyterlab/coreutils';

export function hostVersion(): { app: string; version: string } {
  return { app: PageConfig.getOption('appName') || 'JupyterLab', version: PageConfig.getOption('appVersion') || '' };
}
