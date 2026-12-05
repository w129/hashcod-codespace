// El Catálogo de OpencriptG dentro del MCSI («Constancia PSOT» › código › «Del catálogo»): los MISMOS archivos que usa OpencriptG
// (opencriptg-web/web/ocg/catalog.js, 10 100 tipos en 18 categorías, y generators.js, sus motores con Web Crypto), sin copiarlos.
// Va en un trozo aparte del núcleo del editor (bundle-entry.js › loadOcgCatalog): solo se descarga al abrir el catálogo. Generar ocurre
// en el navegador con el CSPRNG del sistema, igual que en OpencriptG › PSOT (generate(id, 32, {})); nada sale de esta ventana.
import '../../../opencriptg-web/web/ocg/catalog.js';
import '../../../opencriptg-web/web/ocg/generators.js';

let index = null;

/** Los tipos del catálogo como los indexa OpencriptG (hcIndex): id, nombre, variante HCV, categoría, estándar y texto de búsqueda. */
export function catalogIndex() {
  if (index) return index;
  const out = [];
  for (const c of Array.isArray(window.OCG_CATALOG) ? window.OCG_CATALOG : []) {
    for (const t of c.types || []) {
      const label = String(t.originalLabel || t.label || t.id), variant = String(t.hashcodVariant || '');
      out.push({ id: String(t.id), label, variant, cat: String(c.id), catLabel: String(c.label), std: String(t.std || ''), engine: String(t.engine || ''),
        hay: `${label} ${t.id} ${variant} ${t.std || ''} ${t.badge || ''} ${c.label}`.toLowerCase() });
    }
  }
  index = out;
  return out;
}

/** Un valor nuevo de ese tipo, con el motor de OpencriptG. */
export async function catalogGenerate(id) {
  const gen = window.OCG_GEN;
  if (!gen) throw new Error('El motor del catálogo no está disponible.');
  return String(await gen.generate(id, 32, {}));
}
