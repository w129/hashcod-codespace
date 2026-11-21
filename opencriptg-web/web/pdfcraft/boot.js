// Arranca PdfCraft como lo hace el cargador que genera trunk: importa el módulo de wasm-bindgen y lo inicia
// (main() de apps/pdfcraft-web monta la app en <canvas id="pdfcraft">).
import init from './pdfcraft-web.js';
await init({ module_or_path: new URL('./pdfcraft-web_bg.wasm', import.meta.url) });
