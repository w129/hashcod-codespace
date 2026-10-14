#!/usr/bin/env node
// Builds the public documentation (Spanish) from docs-src/*.md + docs-src/changelog.json into docs-site/ (static HTML, no JavaScript, no dependencies).
//   node scripts/build-docs.mjs          (exits 1 if a link or image is broken)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.DOCS_SRC ? path.resolve(process.env.DOCS_SRC) : path.join(root, 'docs-src'), OUT = process.env.DOCS_OUT ? path.resolve(process.env.DOCS_OUT) : path.join(root, 'docs-site');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const problems = [];

/* ---------------------------------------------------------------- markdown subset (raw HTML is never passed through) */
function safeUrl(u, where) {
  u = u.trim();
  if (/^(https?:\/\/|\/|#|[a-z0-9._#/-]+$)/i.test(u) && !/^\s*(javascript|data|vbscript):/i.test(u)) return u;
  problems.push(`${where}: URL no permitida "${u}"`); return '#';
}
function inline(t, where) {
  t = esc(t);
  t = t.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => `<img src="${esc(safeUrl(u, where))}" alt="${a}" loading="lazy">`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a href="${esc(safeUrl(u, where))}"${/^https?:/.test(u) ? ' rel="noopener noreferrer"' : ''}>${a}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return t;
}
const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function md(src, where) {
  const lines = src.replace(/\r/g, '').split('\n'); const out = []; let i = 0;
  const flushPara = (buf) => { if (buf.length) out.push(`<p>${inline(buf.join(' '), where)}</p>`); };
  while (i < lines.length) {
    const L = lines[i];
    if (/^```/.test(L)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue; }
    let m;
    if ((m = /^(#{1,3})\s+(.+)$/.exec(L))) { const n = m[1].length; out.push(`<h${n} id="${slugify(m[2])}">${inline(m[2], where)}</h${n}>`); i++; continue; }
    if (/^>\s?/.test(L)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(buf.join(' '), where)}</blockquote>`); continue; }
    if (/^\|.+\|$/.test(L) && /^\|[\s:|-]+\|$/.test(lines[i + 1] || '')) {
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()); const head = cells(L); i += 2; const rows = [];
      while (i < lines.length && /^\|.+\|$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, where)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, where)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(L)) {
      const ordered = /^\s*\d+\./.test(L); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x, where)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`); continue;
    }
    if (L.trim() === '') { i++; continue; }
    const buf = []; while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,3}\s|```|>|\|.+\||\s*([-*]|\d+\.)\s)/.test(lines[i])) buf.push(lines[i++]); flushPara(buf);
  }
  return out.join('\n');
}

/* ---------------------------------------------------------------- pages */
function front(text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r/g, '')); if (!m) throw new Error('falta el encabezado ---');
  const meta = {}; for (const l of m[1].split('\n')) { const k = l.indexOf(':'); if (k > 0) meta[l.slice(0, k).trim()] = l.slice(k + 1).trim(); }
  return { meta, body: m[2] };
}
const pages = fs.readdirSync(SRC).filter((f) => /^\d+-.+\.md$/.test(f)).sort().map((f) => { const { meta, body } = front(fs.readFileSync(path.join(SRC, f), 'utf8')); return { file: f, ...meta, body }; });
pages.push({ file: '(changelog)', slug: 'changelog', title: 'Changelog', description: 'Qué ha cambiado en la plataforma, con una imagen por cada área.', body: null });
const slugs = new Set(pages.map((p) => p.slug)); if (slugs.size !== pages.length) problems.push('slugs duplicados');

function layout(p, content, idx) {
  const nav = pages.map((q) => `<a href="${q.slug === 'index' ? '/docs' : '/docs/' + q.slug}"${q.slug === p.slug ? ' aria-current="page"' : ''}>${esc(q.title)}</a>`).join('');
  const prev = pages[idx - 1], next = pages[idx + 1];
  const href = (q) => (q.slug === 'index' ? '/docs' : '/docs/' + q.slug);
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.title)} · Documentación de Hashcod Codespace</title><meta name="description" content="${esc(p.description || '')}">
<link rel="icon" href="/docs-site/img/logo.svg" type="image/svg+xml"><link rel="stylesheet" href="/docs-site/docs.css?v=${CSSV}"><link rel="canonical" href="https://hashcodcodespace.dev${href(p)}"></head>
<body><header class="top"><a class="home" href="/docs"><img class="logo" src="/docs-site/img/logo.svg" width="30" height="30" alt="Logo de Hashcod Codespace"><span>Hashcod Codespace · Docs</span><img class="mascota" src="/docs-site/img/mascota.png" height="40" alt="Panda, la mascota de Hashcod, sonriendo"></a><span class="sp"></span><a href="/"><span class="x">Ir a la </span>plataforma</a></header>
<div class="layout"><nav class="side" aria-label="Documentación">${nav}</nav><main>
${content}
<div class="pn">${prev ? `<a href="${href(prev)}">← ${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="${href(next)}">${esc(next.title)} →</a>` : '<span></span>'}</div>
</main></div><footer>Documentación pública de Hashcod Codespace. Última actualización: ${BUILT}.</footer></body></html>
`;
}

/* ---------------------------------------------------------------- changelog + illustration tiles */
function tile(entry) {
  const h = parseInt(crypto.createHash('sha256').update(entry.area).digest('hex').slice(0, 4), 16) % 360;
  const words = entry.title.split(/\s+/), lines = ['', '']; let k = 0;
  for (const w of words) { if ((lines[k] + ' ' + w).trim().length > 26 && k === 0) k = 1; lines[k] = (lines[k] + ' ' + w).trim(); }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" role="img" aria-label="${esc(entry.area + ': ' + entry.title)}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h} 65% 38%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360} 70% 22%)"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="560" cy="70" r="120" fill="#fff" opacity=".07"/><circle cx="70" cy="330" r="150" fill="#fff" opacity=".06"/><text x="36" y="64" font-family="system-ui,sans-serif" font-size="22" font-weight="700" fill="#fff" opacity=".85" letter-spacing="2">${esc(entry.area.toUpperCase())}</text><text x="36" y="196" font-family="system-ui,sans-serif" font-size="38" font-weight="800" fill="#fff">${esc(lines[0])}</text><text x="36" y="244" font-family="system-ui,sans-serif" font-size="38" font-weight="800" fill="#fff">${esc(lines[1])}</text><text x="36" y="328" font-family="system-ui,sans-serif" font-size="18" fill="#fff" opacity=".8">${esc(entry.date)}</text></svg>\n`;
}
function changelog() {
  const data = JSON.parse(fs.readFileSync(path.join(SRC, 'changelog.json'), 'utf8')); fs.mkdirSync(path.join(OUT, 'img/tiles'), { recursive: true });
  let html = `<h1>Changelog</h1><p>${esc(data.note)}</p><div class="entries">`; let lastDay = '';
  for (const e of data.entries) {
    let img = e.image, kind = e.kind;
    if (img) { if (!fs.existsSync(path.join(SRC, 'img', img))) problems.push(`changelog: falta la imagen ${img}`); img = 'img/' + img; kind = kind === 'ejemplo' ? 'ejemplo' : 'captura'; }
    else { const name = crypto.createHash('sha256').update(e.date + e.title).digest('hex').slice(0, 12) + '.svg'; fs.writeFileSync(path.join(OUT, 'img/tiles', name), tile(e)); img = 'img/tiles/' + name; kind = 'ilustración'; }
    if (e.date !== lastDay) { html += `<h2 class="day">${esc(new Date(e.date + 'T12:00:00Z').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }))}</h2>`; lastDay = e.date; }
    html += `<article class="entry"><img src="/docs-site/${esc(img)}" alt="${esc(e.area + ': ' + e.title)}" loading="lazy"><div><div class="meta"><span class="badge${kind === 'captura' ? ' cap' : ''}">${kind === 'captura' ? 'Captura real' : kind === 'ejemplo' ? 'Captura de ejemplo' : 'Ilustración'}</span><span>${esc(e.area)}</span></div><h3>${esc(e.title)}</h3><p>${inline(e.text, 'changelog')}</p></div></article>`;
  }
  return html + '</div>';
}

/* ---------------------------------------------------------------- build */
const BUILT = new Date().toISOString().slice(0, 10);
const cssBytes = fs.readFileSync(path.join(SRC, 'docs.css')); const CSSV = crypto.createHash('sha256').update(cssBytes).digest('hex').slice(0, 8);
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'img'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'docs.css'), cssBytes);
for (const f of fs.readdirSync(path.join(SRC, 'img'))) fs.copyFileSync(path.join(SRC, 'img', f), path.join(OUT, 'img', f));
pages.forEach((p, idx) => {
  let content = p.body === null ? changelog() : md(p.body, p.file);
  content = content.replace(/src="img\//g, 'src="/docs-site/img/');   // images are served by the static handler
  for (const m of content.matchAll(/(?:href)="([^"#]+)(#[^"]*)?"/g)) {   // internal links must resolve
    const h = m[1]; if (/^(https?:|\/privacy$|\/$|\/docs(\/|$)|\/docs-site\/)/.test(h)) continue;
    if (h.startsWith('/')) { problems.push(`${p.slug}: enlace absoluto no permitido ${h}`); continue; }
    if (!slugs.has(h.replace(/\/$/, ''))) problems.push(`${p.slug}: enlace roto "${h}"`);
  }
  content = content.replace(/href="([a-z0-9-]+)(#[^"]*)?"/g, (_, s, a) => `href="${s === 'index' ? '/docs' : '/docs/' + s}${a || ''}"`);
  for (const m of content.matchAll(/src="\/docs-site\/(img\/[^"]+)"/g)) if (!fs.existsSync(path.join(OUT, m[1]))) problems.push(`${p.slug}: falta la imagen ${m[1]}`);
  fs.writeFileSync(path.join(OUT, p.slug + '.html'), layout(p, content, idx));
});
if (problems.length) { console.error('PROBLEMAS:\n' + problems.map((x) => ' - ' + x).join('\n')); process.exit(1); }
console.log(`docs-site: ${pages.length} páginas, ${fs.readdirSync(path.join(OUT, 'img')).length} imágenes`);
