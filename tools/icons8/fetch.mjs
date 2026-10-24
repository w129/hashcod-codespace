#!/usr/bin/env node
// Extractor de iconos Icons8 para Hashcod Codespace.
//
// Por cada icono: descarga PNG 48 y 96 px, descarga un PNG de 1600 px (el máximo disponible) solo para
// vectorizarlo, y genera un SVG (potrace, color currentColor). Actualiza icons.json.
//
// Uso:
//   cd tools/icons8 && npm ci
//   node fetch.mjs lista.txt                # una línea por icono: "<area> <nombre-icons8>"
//   node fetch.mjs lista.txt --style ios-filled
//   node fetch.mjs lista.txt --out icons8-library   # otra carpeta (relativa al repo)
//   node fetch.mjs --resvg                  # solo regenera los SVG de los PNG ya bajados
//   node fetch.mjs lista.txt --style color --raster  # estilos a color: PNG 48/96/512, sin SVG
//     (trazar a SVG pierde los colores; el SVG original de Icons8 no es público)
//   node fetch.mjs lista.txt --concurrency 16        # descargas simultáneas (1..24; 12 con --raster, 6 sin él)
// Si se corta, vuelve a ejecutarlo: salta los iconos que ya tienen PNG y SVG.
//
// El <nombre-icons8> es el commonName de la búsqueda (MCP search_icons o icons8.com).
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import potrace from "potrace";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const outArg = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : join("assets", "icons", "icons8");
const OUT = resolve(ROOT, outArg);
if (relative(ROOT, OUT).startsWith("..")) throw new Error(`--out debe estar dentro del repo: ${outArg}`);
const TRACE_SIZE = 1600; // tamaño máximo que sirve img.icons8.com
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;      // áreas y estilos
const ICON = /^[a-z0-9][a-z0-9-]*$/;            // commonName de Icons8 (admite "--v2")

const args = argv;
const styleIdx = args.indexOf("--style");
const style = styleIdx >= 0 ? args[styleIdx + 1] : "ios-filled";
const resvg = args.includes("--resvg");
// --raster: estilos a color. Sin trazado (potrace es monocromo) y con un PNG grande de 512 px.
const raster = args.includes("--raster");
// --sizes 48,96: tamaños PNG a descargar (por defecto 48/96, y 512 también con --raster).
const sizesIdx = args.indexOf("--sizes");
const SIZES = sizesIdx >= 0
  ? args[sizesIdx + 1].split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 1600)
  : (raster ? [48, 96, 512] : [48, 96]);
// El índice del manifiesto se recorre desde la carpeta 96, así que ese tamaño es obligatorio.
if (!SIZES.includes(96)) throw new Error("--sizes debe incluir 96: p. ej. --sizes 48,96");
// Cada estilo tiene su índice; ios-filled conserva icons.json por compatibilidad.
const MANIFEST = style === "ios-filled" ? "icons.json" : `icons-${style}.json`;
const listFile = args.find((a, i) => !a.startsWith("--") && !["--style", "--out", "--concurrency", "--sizes"].includes(args[i - 1]));
if (!NAME.test(style)) throw new Error(`Estilo inválido: ${style}`);
// Descargas simultáneas. Los estilos --raster solo descargan, así que aguantan más;
// los trazados gastan CPU en potrace. Acotado a 1..24 para no saturar el CDN de Icons8.
const concIdx = args.indexOf("--concurrency");
const CONCURRENCY = Math.min(24, Math.max(1,
  concIdx >= 0 ? Number(args[concIdx + 1]) || 0 : (raster ? 12 : 6)));

const base = join(OUT, style);
const url = (size, name) => `https://img.icons8.com/${style}/${size}/${name}.png`;

async function download(size, name) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url(size, name), { signal: AbortSignal.timeout(20000) });
      if (res.status === 404) return null;
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return buf.subarray(1, 4).toString() === "PNG" ? buf : null;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  return null;
}

function trace(png) {
  return new Promise((resolve, reject) =>
    potrace.trace(png, { threshold: 128, turdSize: 2, optTolerance: 0.2, color: "currentColor" },
      (err, svg) => (err ? reject(err) : resolve(svg))));
}

function cleanSvg(svg) {
  // viewBox fijo, sin width/height ni fondo: escala con CSS y toma el color del texto.
  return svg
    .replace(/<svg[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TRACE_SIZE} ${TRACE_SIZE}">`)
    .replace(/<rect[^>]*\/>/g, "")
    .replace(/\s+stroke="none"/g, "")
    .replace(/\n/g, "")
    .trim() + "\n";
}

async function processIcon(area, name, failures) {
  const last = join(base, String(SIZES[SIZES.length - 1]), area, `${name}.png`);
  if (existsSync(last) && (raster || existsSync(join(base, "svg", area, `${name}.svg`)))) return true; // ya extraído
  const traceSrc = raster ? null : await download(TRACE_SIZE, name);
  if (!raster && !traceSrc) { failures.push(`${area} ${name}`); return false; }
  for (const size of SIZES) {
    // El PNG de 1600 px ya se bajó para trazar: se reutiliza en vez de pedirlo otra vez.
    const png = size === TRACE_SIZE && traceSrc ? traceSrc : await download(size, name);
    if (!png) { failures.push(`${area} ${name} (${size}px)`); return false; }
    mkdirSync(join(base, String(size), area), { recursive: true });
    writeFileSync(join(base, String(size), area, `${name}.png`), png);
  }
  if (raster) return true;
  mkdirSync(join(base, "svg", area), { recursive: true });
  writeFileSync(join(base, "svg", area, `${name}.svg`), cleanSvg(await trace(traceSrc)));
  return true;
}

function writeManifest() {
  const dir96 = join(base, "96");
  const items = [];
  for (const area of existsSync(dir96) ? readdirSync(dir96).sort() : []) {
    for (const f of readdirSync(join(dir96, area)).filter((f) => f.endsWith(".png")).sort()) {
      const name = f.slice(0, -4);
      const rel = (p) => "/" + relative(ROOT, join(OUT, style, p)).split("\\").join("/");
      const item = { id: `${area}/${name}`, area, name, style,
        sizes: Object.fromEntries(SIZES.map((s) => [s, rel(`${s}/${area}/${name}.png`)])),
        source: `https://icons8.com/icons/set/${name}--style-${style}` };
      if (existsSync(join(base, "svg", area, `${name}.svg`))) item.svg = rel(`svg/${area}/${name}.svg`);
      items.push(item);
    }
  }
  writeFileSync(join(OUT, MANIFEST), JSON.stringify(
    { provider: "Icons8", attribution: "Icons by Icons8 (https://icons8.com)",
      license: "Icons8 license (https://icons8.com/license). Not owned by DIKTATCART/Hashcod; no rights granted; use outside the platform at your own risk. See LICENSE-ICONS8.md",
      style, count: items.length, icons: items },
    null, 2) + "\n");
  return items.length;
}

const failures = [];
let done = 0;
if (resvg) {
  const dir96 = join(base, "96");
  for (const area of readdirSync(dir96)) for (const f of readdirSync(join(dir96, area))) {
    const name = f.replace(/\.png$/, "");
    const src = await download(TRACE_SIZE, name);
    if (!src) { failures.push(`${area} ${name}`); continue; }
    mkdirSync(join(base, "svg", area), { recursive: true });
    writeFileSync(join(base, "svg", area, `${name}.svg`), cleanSvg(await trace(src)));
    done++;
  }
} else {
  if (!listFile) throw new Error("Falta la lista: node fetch.mjs lista.txt");
  const jobs = [];
  for (const line of readFileSync(listFile, "utf8").split(/\r?\n/)) {
    const [area, name] = line.trim().split(/\s+/);
    if (!area || area.startsWith("#")) continue;
    if (!NAME.test(area) || !ICON.test(name || "")) { failures.push(`línea inválida: ${line}`); continue; }
    jobs.push([area, name]);
  }
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < jobs.length) {
      const [area, name] = jobs[next++];
      if (await processIcon(area, name, failures)) done++;
    }
  }));
}
const total = writeManifest();
const lic = join(OUT, "LICENSE-ICONS8.md");
const licSrc = join(ROOT, "assets", "icons", "icons8", "LICENSE-ICONS8.md");
if (!existsSync(lic) && existsSync(licSrc)) copyFileSync(licSrc, lic);
console.log(`✔ ${done} iconos procesados · ${total} en ${MANIFEST}`);
if (failures.length) {
  console.log(`✘ ${failures.length} sin resultado (busca el nombre correcto con el MCP):`);
  failures.forEach((f) => console.log("  " + f));
  process.exitCode = 1;
}
