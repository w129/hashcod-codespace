// Núcleo del editor como módulo aparte (components/code-editor/bundle-entry.js, con un trozo por lenguaje): CodeEditor.jsx lo
// importa solo cuando el editor aparece en pantalla. Sus estilos van dentro de su Shadow DOM (editor-core.js): no dependen del nonce.
import { mount, LANGUAGES } from './editor-core';

export const core = Object.freeze({ mount, LANGUAGES });
