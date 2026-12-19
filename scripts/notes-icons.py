# Genera center-empty-state-build/notes/iconData.ts desde los icons.json de Iconify (los datos de Icônes): Lucide (ISC) y el logo
# de Notion de Simple Icons (CC0). Solo lee JSON; no ejecuta nada de los paquetes. Uso:
#   npm pack @iconify-json/lucide @iconify-json/simple-icons   (y descomprimirlos en carpetas propias)
#   python3 -I scripts/notes-icons.py <lucide>/icons.json <simple-icons>/icons.json center-empty-state-build/notes/iconData.ts
# Los nombres se leen de icons.tsx (junto al archivo de salida): cada icon('nombre') y LUCIDE.nombre.
import json, sys, re
import xml.etree.ElementTree as ET
lucide_path, simple_path, out_path = sys.argv[1:4]
import os
L = json.load(open(lucide_path)); S = json.load(open(simple_path))
L_INFO = json.load(open(lucide_path.replace('icons.json', 'info.json')))
S_INFO = json.load(open(simple_path.replace('icons.json', 'info.json')))
SRC = open(os.path.join(os.path.dirname(out_path), 'icons.tsx'), encoding='utf-8').read()
NAMES = sorted(set(re.findall(r"icon\('([a-z0-9-]+)'\)", SRC)) | set(re.findall(r'LUCIDE\.([a-z0-9]+)', SRC)))
TAGS = {'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse'}
DEFAULTS = {('fill', 'none'), ('stroke', 'currentColor'), ('stroke-linecap', 'round'), ('stroke-linejoin', 'round'), ('stroke-width', '2')}
ALLOWED = {'d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'x2', 'y1', 'y2', 'points', 'fill', 'fill-rule', 'clip-rule', 'transform'}
camel = lambda a: re.sub(r'-([a-z])', lambda m: m.group(1).upper(), a)

def resolve(name):
    if name in L['icons']: return L['icons'][name]['body']
    a = L.get('aliases', {}).get(name)
    if a and a['parent'] in L['icons'] and len(a) == 1: return L['icons'][a['parent']]['body']
    raise SystemExit(f'falta {name}')

def flatten(el, inherited, out):
    for ch in el:
        tag = ch.tag.split('}')[-1]
        attrs = dict(inherited); attrs.update(ch.attrib)
        if tag == 'g': flatten(ch, attrs, out); continue
        if tag not in TAGS: raise SystemExit(f'etiqueta {tag}')
        clean = {}
        for k, v in attrs.items():
            if (k, v) in DEFAULTS: continue
            if k in ('stroke', 'stroke-linecap', 'stroke-linejoin', 'stroke-width'): continue
            if k not in ALLOWED: raise SystemExit(f'atributo {k}')
            clean[camel(k)] = v
        out.append([tag, clean])

def tree(body):
    root = ET.fromstring(f'<svg xmlns="http://www.w3.org/2000/svg">{body}</svg>')
    out = []; flatten(root, {}, out); return out

data = {n: tree(resolve(n)) for n in NAMES}
notion = tree(S['icons']['notion']['body'])
with open(out_path, 'w') as f:
    f.write('// GENERADO por un script a partir de Iconify (los mismos datos que muestra Icônes, github.com/made-in-common/icones).\n')
    f.write(f"// Lucide (paquete @iconify-json/lucide {L_INFO.get('version') or json.load(open(lucide_path.replace('icons.json', 'package.json')))['version']}) · licencia {L_INFO['license']['title']} · {L_INFO['author']['url']}\n")
    f.write(f"// Logo de Notion: Simple Icons {S_INFO.get('version', '')} · licencia {S_INFO['license']['title']}. «Notion» es marca de Notion Labs, Inc.\n")
    f.write('// Son datos tipados (etiqueta + atributos), no HTML: icons.tsx los pinta con React.createElement. No editar a mano.\n\n')
    f.write("export type IconTag = 'path' | 'circle' | 'rect' | 'line' | 'polyline' | 'polygon' | 'ellipse';\n")
    f.write('export type IconNode = readonly [IconTag, Readonly<Record<string, string>>];\n\n')
    f.write('export const LUCIDE = {\n')
    for n in NAMES:
        f.write(f'  {json.dumps(n)}: {json.dumps(data[n], ensure_ascii=False)},\n')
    f.write('} as const satisfies Record<string, readonly IconNode[]>;\n\n')
    f.write('export type LucideName = keyof typeof LUCIDE;\n\n')
    f.write(f'export const NOTION_LOGO: readonly IconNode[] = {json.dumps(notion)};\n')
print(len(NAMES), 'iconos')
