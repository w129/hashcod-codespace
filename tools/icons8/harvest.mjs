#!/usr/bin/env node
// Arma la lista de iconos de un estilo, categoría por categoría, para fetch.mjs.
//
// Busca cada subcategoría de categories.json en la búsqueda pública de Icons8
// (el mismo índice que usa el MCP), pagina los resultados y guarda una línea
// "<categoria> <commonName>" por icono, sin repetidos.
//
// Uso: node harvest.mjs salida.txt [--style ios_filled] [--skip logos,cinema]
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = args.find((a, i) => !a.startsWith("--") && !String(args[i - 1]).startsWith("--"));
const platform = opt("--style", "ios_filled");
// Marcas, personajes y celebridades: material de terceros que no se extrae.
const skip = new Set(opt("--skip", "logos,cinema,characters,free-icons").split(","));
const SAFE = /^[a-z0-9][a-z0-9-]*$/;
const PAGE = 100;
const MAX_PAGES = 10;
if (!out) throw new Error("Uso: node harvest.mjs salida.txt");

const cats = JSON.parse(readFileSync(join(HERE, "categories.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function search(term, offset) {
  const u = `https://search.icons8.com/api/iconsets/v5/search?term=${encodeURIComponent(term)}&platform=${platform}&amount=${PAGE}&offset=${offset}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(20000) });
      if (res.ok) return await res.json();
    } catch {}
    await sleep(2000 * (attempt + 1));
  }
  return { icons: [] };
}

const seen = new Map();
for (const cat of cats) {
  if (skip.has(cat.code)) continue;
  const terms = [cat.name, ...cat.subs.filter((s) => !/celebrit/i.test(s))];
  let added = 0;
  for (const term of terms) {
    for (let p = 0; p < MAX_PAGES; p++) {
      const data = await search(term, p * PAGE);
      const icons = data.icons || [];
      for (const ic of icons) {
        const name = ic.commonName;
        if (!SAFE.test(name || "") || seen.has(name) || ic.isExplicit) continue;
        if (!String(ic.category || "").toLowerCase().includes(cat.name.toLowerCase())) continue;
        seen.set(name, cat.code);
        added++;
      }
      if (icons.length < PAGE) break;
      await sleep(250);
    }
  }
  console.log(`${cat.code}: +${added} (total ${seen.size})`);
}
writeFileSync(out, [...seen].map(([n, c]) => `${c} ${n}`).join("\n") + "\n");
console.log(`✔ ${seen.size} iconos en ${out}`);
