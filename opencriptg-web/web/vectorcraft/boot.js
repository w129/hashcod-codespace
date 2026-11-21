// Arranque de VectorCraft (WASM generado con wasm-bindgen --target web). Sin scripts en línea: cumple la CSP.
import init from "./vectorcraft-web.js";
init({ module_or_path: new URL("./vectorcraft-web_bg.wasm", import.meta.url) }).catch((e) => {
  const el = document.getElementById("vectorcraft_loading");
  if (el) el.textContent = "VectorCraft no pudo arrancar: " + (e && e.message ? e.message : e);
  console.error(e);
});
