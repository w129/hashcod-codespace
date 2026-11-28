// Menú «Crear» del editor: el botón (+) de la barra abre hacia abajo esta ventanita con todo lo que se puede crear (archivo, carpeta,
// plantillas…), pensada para ir sumando más herramientas de crear. Patrón DropdownMenu de shadcn/ui (Radix, MIT) con el acabado de
// los menús de Watermelon UI: grupos con su etiqueta, icono en su cuadrito, título con una línea de ayuda y entrada suave desde
// arriba (sin animación con «reducir movimiento»). Teclado de menú: ↑/↓, Inicio/Fin, Enter, Esc devuelve el foco al (+).
import React from 'react';
import { createPortal } from 'react-dom';

const WIDTH = 288;

/** Plantillas reales que crea el menú. Cada una es una lista de archivos; `folder` las mete en una carpeta nueva. */
export const TEMPLATES = [
  { id: 'readme', label: 'README.md', hint: 'Presenta el proyecto', files: [{ name: 'README.md', doc: '# Mi proyecto\n\nQué hace, en una frase.\n\n## Empezar\n\n```bash\nnpm install\nnpm start\n```\n\n## Licencia\n\nMIT\n' }] },
  { id: 'gitignore', label: '.gitignore', hint: 'Lo que Git no debe subir', files: [{ name: '.gitignore', doc: '# Dependencias y compilados\nnode_modules/\ndist/\nbuild/\n\n# Secretos y entorno\n.env\n.env.*\n!.env.example\n\n# Sistema y registros\n.DS_Store\nThumbs.db\n*.log\n' }] },
  { id: 'package', label: 'package.json', hint: 'Proyecto de Node.js', files: [{ name: 'package.json', doc: '{\n  "name": "mi-proyecto",\n  "version": "1.0.0",\n  "private": true,\n  "type": "module",\n  "scripts": {\n    "start": "node main.js"\n  }\n}\n' }] },
  { id: 'html', label: 'index.html', hint: 'Página HTML5 en español', files: [{ name: 'index.html', doc: '<!doctype html>\n<html lang="es">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Mi página</title>\n</head>\n<body>\n  <h1>Hola</h1>\n</body>\n</html>\n' }] },
  { id: 'web', label: 'Proyecto web', hint: 'Carpeta con HTML, CSS y JavaScript', folder: 'web', files: [
    { name: 'index.html', doc: '<!doctype html>\n<html lang="es">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Mi proyecto web</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <main>\n    <h1>Hola</h1>\n    <button id="saludo" type="button">Saludar</button>\n  </main>\n  <script src="main.js" type="module"></script>\n</body>\n</html>\n' },
    { name: 'style.css', doc: ':root {\n  color-scheme: light dark;\n  font-family: system-ui, sans-serif;\n}\n\nmain {\n  max-width: 40rem;\n  margin: 4rem auto;\n  padding: 0 1rem;\n}\n' },
    { name: 'main.js', doc: 'const boton = document.querySelector("#saludo");\n\nboton.addEventListener("click", () => {\n  boton.textContent = "¡Hola!";\n});\n\nconsole.log("Proyecto listo");\n' },
  ] },
];

export default function CreateMenu({ anchor, items, dark, onClose }) {
  const panel = React.useRef(null);
  const [pos, setPos] = React.useState(null);
  const place = React.useCallback(() => {
    const r = anchor.current?.getBoundingClientRect(); if (!r) return;
    const width = Math.min(WIDTH, window.innerWidth - 16);
    setPos({ top: Math.round(r.bottom + 6), left: Math.round(Math.max(8, Math.min(r.left, window.innerWidth - width - 8))), width, maxHeight: Math.max(160, window.innerHeight - r.bottom - 18) });
  }, [anchor]);
  React.useLayoutEffect(place, [place]);
  React.useEffect(() => {
    const away = e => { if (!panel.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose(false); };
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true); document.addEventListener('pointerdown', away, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', away, true); };
  }, [place, onClose, anchor]);
  React.useEffect(() => { if (pos) panel.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus(); }, [Boolean(pos)]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = it => { if (it.disabled) return; onClose(false); setTimeout(() => it.run(), 0); };
  const onKey = e => {
    const all = [...panel.current.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])')], i = all.indexOf(document.activeElement);
    const go = j => { e.preventDefault(); all[(j + all.length) % all.length]?.focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (e.key === 'Tab') onClose(false);
  };
  if (!pos) return null;
  let last = '';
  return createPortal(<div ref={panel} className={`hce-create${dark ? ' is-dark' : ''}`} role="menu" aria-label="Crear" style={pos} onKeyDown={onKey}>
    {items.map(it => {
      const head = it.group !== last ? <p key={`g-${it.group}`} className="hce-create-group" role="presentation">{it.group}</p> : null;
      last = it.group;
      return <React.Fragment key={it.id}>{head}
        <button type="button" role="menuitem" className="hce-create-item" data-create={it.id} aria-disabled={it.disabled || undefined} tabIndex={-1}
          title={it.disabled && it.why ? it.why : undefined} onClick={() => pick(it)}>
          <span className="hce-create-icon" aria-hidden="true">{it.icon}</span>
          <span className="hce-create-text"><b>{it.label}</b><small>{it.disabled && it.why ? it.why : it.hint}</small></span>
          {it.keys && <kbd>{it.keys}</kbd>}
        </button>
      </React.Fragment>;
    })}
  </div>, document.body);
}
