// Cargador del worker de OCR (apps/pdfcraft-ocr-worker), como el que escribe trunk con data-loader-shim:
// la página lo nombra en <meta name="pdfcraft-ocr-worker"> y lo abre como worker de módulo.
import init from './pdfcraft-ocr-worker.js';
await init({ module_or_path: new URL('./pdfcraft-ocr-worker_bg.wasm', import.meta.url) });
