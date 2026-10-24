#!/usr/bin/env node
// Arma la lista de iconos de un estilo, categoría por categoría, para fetch.mjs.
//
// Busca cada subcategoría de categories.json en la búsqueda pública de Icons8
// (el mismo índice que usa el MCP), pagina los resultados y guarda una línea
// "<categoria> <commonName>" por icono, sin repetidos.
//
// Uso: node harvest.mjs salida.txt [--style ios_filled] [--skip logos,cinema] [--concurrency 6]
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
// Términos buscados a la vez (1..12). Los resultados se mezclan en orden de término,
// así que la lista sale igual que en serie, solo más rápido.
const TERMS_AT_ONCE = Math.min(12, Math.max(1, Number(opt("--concurrency", 6)) || 6));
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
  // Varios términos en paralelo; cada uno guarda sus nombres aparte.
  const found = terms.map(() => []);
  let next = 0;
  await Promise.all(Array.from({ length: TERMS_AT_ONCE }, async () => {
    while (next < terms.length) {
      const i = next++;
      for (let p = 0; p < MAX_PAGES; p++) {
        const data = await search(terms[i], p * PAGE);
        const icons = data.icons || [];
        for (const ic of icons) {
          const name = ic.commonName;
          if (!SAFE.test(name || "") || ic.isExplicit) continue;
          if (!String(ic.category || "").toLowerCase().includes(cat.name.toLowerCase())) continue;
          found[i].push(name);
        }
        if (icons.length < PAGE) break;
        await sleep(250);
      }
    }
  }));
  // Mezcla en orden de término: el resultado no depende de quién terminó antes.
  for (const names of found) for (const name of names) {
    if (seen.has(name)) continue;
    seen.set(name, cat.code);
    added++;
  }
  console.log(`${cat.code}: +${added} (total ${seen.size})`);
}
writeFileSync(out, [...seen].map(([n, c]) => `${c} ${n}`).join("\n") + "\n");
console.log(`✔ ${seen.size} iconos en ${out}`);
