// Arranque de VectorCraft (WASM generado con wasm-bindgen --target web). Sin scripts en línea: cumple la CSP.
// Dentro de la ventana de OpencriptG, con WebGPU el motor pierde el dispositivo gráfico una y otra vez y el lienzo se queda vacío;
// con WebGL2 funciona igual en cualquier tarjeta. Por eso se le oculta WebGPU antes de arrancar (wgpu elige entonces WebGL2).
try { Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }); } catch { /* sin WebGPU: nada que ocultar */ }
import("./vectorcraft-web.js").then(({ default: init }) =>
  init({ module_or_path: new URL("./vectorcraft-web_bg.wasm", import.meta.url) })
).catch((e) => {
  const el = document.getElementById("vectorcraft_loading");
  if (el) el.textContent = "VectorCraft no pudo arrancar: " + (e && e.message ? e.message : e);
  console.error(e);
});
