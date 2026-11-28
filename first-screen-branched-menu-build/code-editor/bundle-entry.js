// Núcleo del editor como módulo aparte (components/code-editor/bundle-entry.js, con un trozo por lenguaje): CodeEditor.jsx lo
// importa solo cuando el editor aparece en pantalla.
import { EditorView } from '@codemirror/view';
import { mount, LANGUAGES } from './editor-core';

// La CSP de la página solo acepta estilos con su nonce: CodeMirror lo usa para los suyos.
const nonce = document.querySelector('script[nonce]')?.nonce || '';
export const core = Object.freeze({
  mount: (parent, opts) => mount(parent, { ...opts, nonce }),
  LANGUAGES,
  cspNonce: EditorView.cspNonce,
});
