import init from './wordcraft-0.7.0.js';
init({ module_or_path: new URL('./wordcraft_bg-0.7.0.wasm', import.meta.url) }).then(() => { document.getElementById('wordcraft_loading')?.remove(); }).catch(e => {
  const el = document.getElementById('wordcraft_loading');
  if (el) { el.style.pointerEvents = 'auto'; el.textContent = 'WordCraft no pudo iniciar: se necesita un navegador con WebGPU o WebGL2.'; }
  console.error(e);
});
