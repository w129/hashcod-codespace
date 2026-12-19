// Árbol de archivos del editor (herramienta «Archivos»). Adaptación del FileTree de jalco-ui (ui.justinlevine.me, por Justin Levine):
// filas de 13 px con sangría de 20 px por nivel, flecha que gira al abrir, carpeta azul (#54aeff) con relleno suave, insignias de
// color por extensión (modo «colored») y su manejo con teclado (role=tree/treeitem, flechas, Inicio/Fin). Aquí además: abrir el
// archivo al tocarlo, el actual resaltado, crear un archivo o una carpeta dentro de otra y borrar carpetas vacías.
import React from 'react';

// Insignias de color por extensión: las del FileTree original y, con el mismo estilo, las de los demás lenguajes del editor.
const BADGES = {
  ts: ['#3178c6', 'TS'], tsx: ['#3178c6', 'TX'], js: ['#f7df1e', 'JS'], jsx: ['#f7df1e', 'JX'], json: ['#a8a8a8', '{}'], md: ['#519aba', 'M'],
  mdx: ['#519aba', 'MX'], css: ['#563d7c', '#'], html: ['#e34c26', '<>'], svg: ['#ffb13b', '◇'], png: ['#a074c4', '▪'], jpg: ['#a074c4', '▪'],
  gif: ['#a074c4', '▪'], yaml: ['#cb171e', 'Y'], yml: ['#cb171e', 'Y'], toml: ['#9c4121', 'T'], env: ['#ecd53f', '·'], gitignore: ['#f05032', 'G'],
  gitkeep: ['#f05032', 'G'], lock: ['#a8a8a8', 'L'], sh: ['#89e051', '$'], bash: ['#89e051', '$'], py: ['#3572a5', 'Py'], rs: ['#dea584', 'Rs'],
  go: ['#00add8', 'Go'],
  // Mismo estilo, colores de GitHub Linguist.
  java: ['#b07219', 'J'], php: ['#4f5d95', 'Ph'], rb: ['#cc342d', 'Rb'], c: ['#555555', 'C'], h: ['#555555', 'H'], cpp: ['#f34b7d', 'C+'], cs: ['#178600', 'C#'],
  kt: ['#a97bff', 'Kt'], swift: ['#f05138', 'Sw'], sql: ['#e38c00', 'SQ'], dart: ['#00b4ab', 'Da'], lua: ['#000080', 'Lu'], r: ['#198ce7', 'R'],
  scala: ['#c22d40', 'Sc'], hs: ['#5e5086', 'Hs'], ex: ['#6e4a7e', 'Ex'], zig: ['#ec915c', 'Zi'], vue: ['#41b883', 'V'], svelte: ['#ff3e00', 'S'],
  xml: ['#0060ac', 'X'], txt: ['#a8a8a8', 'Tx'], ps1: ['#012456', 'PS'], pl: ['#0298c3', 'Pl'], jl: ['#a270ba', 'Jl'], m: ['#e16737', 'M'],
};
const extOf = name => { const n = name.split('/').pop(); if (/^\.[^.]+$/.test(n)) return n.slice(1).toLowerCase(); return n.includes('.') ? n.split('.').pop().toLowerCase() : ''; };

export function FolderIcon({ open }: { open?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ color: '#54aeff', flex: 'none' }}>
    {open
      ? <><path d="M1.75 3.5A1.25 1.25 0 0 1 3 2.25h3.1l1.4 1.5h5.5A1.25 1.25 0 0 1 14.25 5v.5H1.75z" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M1.75 5.5h12.5l-1.2 7a1.25 1.25 0 0 1-1.23 1H2.98a1.25 1.25 0 0 1-1.23-1.25z" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></>
      : <path d="M1.75 3.75A1.5 1.5 0 0 1 3.25 2.25h2.9l1.4 1.5h5.2a1.5 1.5 0 0 1 1.5 1.5v6.75a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5z" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />}
  </svg>;
}
export function FileBadge({ name }) {
  const b = BADGES[extOf(name)];
  if (!b) return <svg className="hce-ft-doc" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 1.75h5l3.25 3.25v8a1.25 1.25 0 0 1-1.25 1.25H4A1.25 1.25 0 0 1 2.75 13V3A1.25 1.25 0 0 1 4 1.75z" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /><path d="M9 1.75V5h3.25" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>;
  return <span className="hce-ft-badge" aria-hidden="true" style={{ backgroundColor: `${b[0]}20`, color: b[0] }}>{b[1]}</span>;
}
const Chevron = ({ open }) => <svg className={`hce-ft-chevron${open ? ' is-open' : ''}`} width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M5.25 3.5L8.75 7L5.25 10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Construye el árbol a partir de las rutas de los archivos abiertos y de las carpetas creadas (vacías o no). */
export function buildTree(files, folders) {
  const root = { children: new Map() };
  const ensure = path => {
    let node = root, acc = '';
    for (const part of path.split('/').filter(Boolean)) {
      acc = acc ? `${acc}/${part}` : part;
      if (!node.children.has(part)) node.children.set(part, { name: part, path: acc, children: new Map(), folder: true });
      node = node.children.get(part);
    }
    return node;
  };
  for (const f of folders) ensure(f);
  for (const f of files) {
    const parts = f.name.split('/').filter(Boolean), base = parts.pop();
    ensure(parts.join('/')).children.set(`\u0000${base}`, { name: base, path: f.name, file: f });
  }
  const toList = node => [...node.children.values()]
    .sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name, 'es', { numeric: true }) : a.folder ? -1 : 1))
    .map(n => (n.folder ? { ...n, children: toList(n) } : n));
  return toList(root);
}

export default function FileTree({ tree, activePath, collapsed, onToggle, onOpen, onNewFileIn, onNewFolderIn, onDeleteFolder, emptyFolders }) {
  const rootRef = React.useRef(null);
  // Teclado como el original: ↑/↓ entre filas, → abre (o baja), ← cierra (o sube), Inicio/Fin.
  const onKeyDown = e => {
    const rows = [...(rootRef.current?.querySelectorAll('[role="treeitem"] > .hce-ft-row') || [])];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    const item = rows[i].parentElement, isFolder = item.hasAttribute('aria-expanded'), open = item.getAttribute('aria-expanded') === 'true';
    const go = j => { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, j))]?.focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (isFolder && !open) onToggle(item.dataset.path); else go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (isFolder && open) onToggle(item.dataset.path); else go(i - 1); }
  };
  const render = (nodes, depth) => nodes.map(n => {
    if (n.folder) {
      const open = !collapsed.has(n.path), empty = emptyFolders.has(n.path);
      return <div key={n.path} role="treeitem" aria-expanded={open} aria-selected="false" data-path={n.path}>
        <button type="button" className="hce-ft-row" style={{ paddingLeft: `${depth * 20 + 6}px` }} aria-label={`${open ? 'Cerrar' : 'Abrir'} la carpeta ${n.name}`} onClick={() => onToggle(n.path)}>
          <Chevron open={open} /><FolderIcon open={open} /><span className="hce-ft-name">{n.name}</span>
        </button>
        <span className="hce-ft-actions">
          <button type="button" className="hce-ft-act" aria-label={`Archivo nuevo en ${n.path}`} title={`Archivo nuevo en ${n.path}`} onClick={() => onNewFileIn(n.path)}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
          </button>
          <button type="button" className="hce-ft-act" aria-label={`Carpeta nueva en ${n.path}`} title={`Carpeta nueva en ${n.path}`} onClick={() => onNewFolderIn(n.path)}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 3a1 1 0 0 1 1-1h2.2l1 1.1h3.8a1 1 0 0 1 1 1V9a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" fill="none" /><path d="M6 5v3M4.5 6.5h3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" /></svg>
          </button>
          {empty && <button type="button" className="hce-ft-act" aria-label={`Borrar la carpeta vacía ${n.path}`} title="Borrar la carpeta (está vacía)" onClick={() => onDeleteFolder(n.path)}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 3.5h7M4.75 3.5V2.5h2.5v1M3.5 3.5l.5 6h4l.5-6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
          </button>}
        </span>
        {open && <div role="group">{n.children.length ? render(n.children, depth + 1) : <p className="hce-ft-empty" style={{ paddingLeft: `${(depth + 1) * 20 + 26}px` }}>Carpeta vacía</p>}</div>}
      </div>;
    }
    const current = n.path === activePath;
    return <div key={n.path} role="treeitem" aria-selected={current} data-path={n.path}>
      <button type="button" className={`hce-ft-row is-file${current ? ' is-current' : ''}`} style={{ paddingLeft: `${depth * 20 + 6}px` }} aria-label={n.name} title={n.path} onClick={() => onOpen(n.file.id)}>
        <span className="hce-ft-spacer" aria-hidden="true" /><FileBadge name={n.name} /><span className="hce-ft-name">{n.name}</span>
      </button>
    </div>;
  });
  return <div ref={rootRef} className="hce-ft" role="tree" aria-label="Archivos del proyecto" onKeyDown={onKeyDown} data-slot="file-tree">{render(tree, 0)}</div>;
}
