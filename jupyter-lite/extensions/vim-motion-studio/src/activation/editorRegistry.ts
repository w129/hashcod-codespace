// Registers the Vim extension with JupyterLab's editor extension registry, so every CodeMirror editor (files, notebook cells)
// gets it without replacing JupyterLab's editor.
import { EditorExtensionRegistry, type IEditorExtensionRegistry } from '@jupyterlab/codemirror';
import type { ViewRegistry } from '../integrations/codemirror';

export const EXTENSION_NAME = 'vimMotionStudio';

export function registerEditorExtension(registry: IEditorExtensionRegistry, views: ViewRegistry): void {
  registry.addExtension({
    name: EXTENSION_NAME,
    factory: () => EditorExtensionRegistry.createImmutableExtension(views.extension()),
  });
}
