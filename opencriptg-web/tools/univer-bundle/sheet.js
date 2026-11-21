// Hoja de cálculo de OpencriptG: Univer (Apache-2.0, © DreamNum Co., Ltd.) empaquetado localmente.
// Corre dentro de un iframe del mismo origen y habla con la ventana principal por postMessage:
//   padre → hoja: {type:"load", snapshot, dark}  ·  {type:"get", id}  ·  {type:"theme", dark}
//   hoja → padre: {type:"ready"}  ·  {type:"data", id, snapshot}  ·  {type:"dirty"}  ·  {type:"stats", text}
import { createUniver, LocaleType, mergeLocales, defaultTheme } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import sheetsEs from "@univerjs/preset-sheets-core/locales/es-ES";
import "@univerjs/preset-sheets-core/lib/index.css";

const send = (m) => { try { parent.postMessage(m, location.origin); } catch (e) {} };
const params = new URLSearchParams(location.search);
let dark = params.get("dark") !== "0";

const { univerAPI } = createUniver({
  locale: LocaleType.ES_ES,
  locales: { [LocaleType.ES_ES]: mergeLocales(sheetsEs) },
  theme: defaultTheme,
  darkMode: dark,
  presets: [UniverSheetsCorePreset({ container: "app" })],
});

let unitId = null;
let loading = false;
let dirtyTimer = 0;

function load(snapshot) {
  loading = true;
  try {
    if (unitId) univerAPI.disposeUnit(unitId);
    const wb = univerAPI.createWorkbook(snapshot || { name: "Libro1" });
    unitId = wb.getId();
  } finally {
    setTimeout(() => { loading = false; }, 300);
  }
}

univerAPI.addEvent(univerAPI.Event.CommandExecuted, (ev) => {
  if (loading || !ev || !ev.type) return;
  if (ev.type === 2) { // mutación: el libro cambió
    clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(() => send({ type: "dirty" }), 120);
  }
});

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== parent) return;
  const m = e.data || {};
  if (m.type === "load") { if (typeof m.dark === "boolean" && m.dark !== dark) { dark = m.dark; univerAPI.toggleDarkMode(dark); } load(m.snapshot); send({ type: "loaded" }); }
  else if (m.type === "get") {
    const wb = univerAPI.getActiveWorkbook();
    send({ type: "data", id: m.id, snapshot: wb ? wb.save() : null });
  } else if (m.type === "theme") { dark = !!m.dark; univerAPI.toggleDarkMode(dark); }
});

load(null);
send({ type: "ready" });
