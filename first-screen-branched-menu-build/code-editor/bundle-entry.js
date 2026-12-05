// Núcleo del editor como módulo aparte (components/code-editor/bundle-entry.js, con un trozo por lenguaje): CodeEditor.jsx lo
// importa solo cuando el editor aparece en pantalla. Sus estilos van dentro de su Shadow DOM (editor-core.js): no dependen del nonce.
import { mount, LANGUAGES } from './editor-core';
import { formatCode, renderMarkdown, runJavaScript, FORMAT_LANGS } from './tools';

import { exportMarkdownPdf, exportMarkdownPng } from './markdown-pdf';
import { exportMarkdownJson } from './markdown-json.mjs';
import { exportMarkdownHtml } from './markdown-html';
import { countDocumentTokens } from './document-tokens.mjs';

export const core = Object.freeze({ mount, LANGUAGES, tools: Object.freeze({ formatCode, renderMarkdown, runJavaScript, FORMAT_LANGS, countDocumentTokens, exportMarkdownPdf: options => exportMarkdownPdf({...options,renderMarkdown}), exportMarkdownPng: options => exportMarkdownPng({...options,renderMarkdown}), exportMarkdownHtml: options => exportMarkdownHtml({...options,renderMarkdown}), exportMarkdownJson,
  // Catálogo de OpencriptG para «Constancia PSOT» (code-editor/psot/ocg-catalog.js): un trozo aparte, solo al abrirlo
  loadOcgCatalog: () => import('./psot/ocg-catalog.js') }) });
