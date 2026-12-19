# Genera los conjuntos completos del selector de iconos de Notas (como el de Notion), que la interfaz carga solo al abrirlo:
#   center-empty-state-build/notes/iconSets/emoji.ts   todos los emoji (Emoji ≤ 15.0) con nombre y etiquetas en español e inglés,
#                                                        grupo y tonos de piel. Datos: emojibase-data (MIT, CLDR de Unicode).
#   center-empty-state-build/notes/iconSets/lucide.ts  todos los iconos de Lucide (ISC) como árboles tipados (sin HTML), con
#                                                        etiquetas de búsqueda de lucide-static y un diccionario español → inglés.
# Solo lee JSON; no ejecuta nada de los paquetes. Uso (cada paquete descomprimido en su propia carpeta con «npm pack»):
#   python3 -I scripts/notes-icon-sets.py <emojibase-data> <@iconify-json/lucide> <lucide-static> center-empty-state-build/notes/iconSets
import json, os, re, sys
import xml.etree.ElementTree as ET

emoji_dir, iconify_dir, static_dir, out_dir = sys.argv[1:5]
os.makedirs(out_dir, exist_ok=True)
load = lambda *p: json.load(open(os.path.join(*p), encoding='utf-8'))
fold = lambda s: re.sub(r'[\u0300-\u036f]', '', __import__('unicodedata').normalize('NFD', s)).lower()

# ---------------------------------------------------------------- emoji
es = load(emoji_dir, 'es', 'data.json'); en = {e['hexcode']: e for e in load(emoji_dir, 'en', 'data.json')}
emoji_ver = load(emoji_dir, 'package.json')['version']
# Grupos de Notion: personas (emoticonos + personas), naturaleza, comida, actividades, viajes, objetos, símbolos, banderas.
GROUPS = ['Personas', 'Animales y naturaleza', 'Comida y bebida', 'Actividades', 'Viajes y lugares', 'Objetos', 'Símbolos', 'Banderas']
GROUP_OF = {0: 0, 1: 0, 3: 1, 4: 2, 6: 3, 5: 4, 7: 5, 8: 6, 9: 7}
TONES = ['1F3FB', '1F3FC', '1F3FD', '1F3FE', '1F3FF']
rows = []
for e in sorted(es, key=lambda x: x.get('order', 1e9)):
    g = GROUP_OF.get(e.get('group'))
    if g is None or float(e.get('version', 99)) > 15.0:
        continue
    words = set(fold(t) for t in e.get('tags', [])) | set(fold(e['label']).split())
    eng = en.get(e['hexcode'], {})
    words |= set(fold(t) for t in eng.get('tags', [])) | set(fold(eng.get('label', '')).split())
    words.discard(''); words -= set(fold(e['label']).split())
    skins = ''
    if e.get('skins'):
        by_tone = []
        for tone in TONES:
            # el tono simple (no las combinaciones de dos personas con tonos distintos)
            pick = next((s['emoji'] for s in e['skins'] if tone in s['hexcode'] and not any(o in s['hexcode'] for o in TONES if o != tone)), '')
            by_tone.append(pick)
        if all(by_tone):
            skins = ' '.join(by_tone)
    row = [e['emoji'], e['label'], ' '.join(sorted(words))[:160], g]
    if skins:
        row.append(skins)
    rows.append(row)

with open(os.path.join(out_dir, 'emoji.ts'), 'w', encoding='utf-8') as f:
    f.write(f'// GENERADO por scripts/notes-icon-sets.py desde emojibase-data {emoji_ver} (MIT; nombres de CLDR de Unicode). No editar a mano.\n')
    f.write('// Cada fila: [emoji, nombre en español, palabras de búsqueda (español e inglés), grupo, tonos de piel claro→oscuro].\n')
    f.write('export type EmojiRow = readonly [string, string, string, number] | readonly [string, string, string, number, string];\n')
    f.write(f'export const EMOJI_GROUPS: readonly string[] = {json.dumps(GROUPS, ensure_ascii=False)};\n')
    f.write('export const EMOJI: readonly EmojiRow[] = [\n')
    for r in rows:
        f.write('  ' + json.dumps(r, ensure_ascii=False) + ',\n')
    f.write('];\n')

# ---------------------------------------------------------------- iconos de Lucide
L = load(iconify_dir, 'icons.json'); tags = load(static_dir, 'tags.json')
TAGS = {'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse'}
ALLOWED = {'d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'x2', 'y1', 'y2', 'points', 'fill', 'fill-rule', 'clip-rule', 'transform'}
camel = lambda a: re.sub(r'-([a-z])', lambda m: m.group(1).upper(), a)
def tree(body):
    out = []
    def walk(el, inh):
        for ch in el:
            tag = ch.tag.split('}')[-1]; attrs = dict(inh); attrs.update(ch.attrib)
            if tag == 'g': walk(ch, attrs); continue
            if tag not in TAGS: raise SystemExit('etiqueta ' + tag)
            clean = {}
            for k, v in attrs.items():
                if k in ('stroke', 'stroke-linecap', 'stroke-linejoin', 'stroke-width') or (k, v) == ('fill', 'none'): continue
                if k not in ALLOWED: raise SystemExit('atributo ' + k)
                clean[camel(k)] = v
            out.append([tag, clean])
    walk(ET.fromstring(f'<svg xmlns="http://www.w3.org/2000/svg">{body}</svg>'), {})
    return out

names = sorted(L['icons'])
vocab = set()
icon_tags = {}
for n in names:
    t = [fold(x) for x in tags.get(n, [])][:10]
    icon_tags[n] = ' '.join(t)
    vocab |= set(n.split('-')) | set(w for x in t for w in x.split())

# Español → inglés para buscar iconos en español. Primero un núcleo escrito a mano con las palabras de interfaz más usadas
# (en orden de preferencia); después, de los nombres CLDR de cada emoji, los pares español → inglés que más se repiten, pesados
# por lo específica que es la palabra inglesa (así «estrella» lleva a «star» y no a «and»).
CORE = {
    'casa': 'house home', 'inicio': 'house home', 'hogar': 'house home', 'usuario': 'user', 'persona': 'user person', 'perfil': 'user circle',
    'equipo': 'users team', 'gente': 'users', 'estrella': 'star', 'favorito': 'star', 'corazon': 'heart', 'flecha': 'arrow', 'carpeta': 'folder',
    'archivo': 'file', 'documento': 'file text', 'nota': 'notebook sticky', 'notas': 'notebook sticky', 'libro': 'book', 'ajustes': 'settings cog',
    'configuracion': 'settings cog', 'engranaje': 'cog settings', 'correo': 'mail', 'email': 'mail', 'mensaje': 'message', 'chat': 'message',
    'buscar': 'search', 'busqueda': 'search', 'dinero': 'banknote dollar wallet coins', 'cartera': 'wallet', 'pago': 'credit card',
    'tarjeta': 'card credit', 'grafico': 'chart', 'grafica': 'chart', 'estadisticas': 'chart', 'tarea': 'check todo', 'tareas': 'list todo',
    'lista': 'list', 'nube': 'cloud', 'codigo': 'code', 'enlace': 'link', 'candado': 'lock', 'seguridad': 'shield lock', 'escudo': 'shield',
    'llave': 'key', 'clave': 'key', 'reloj': 'clock', 'hora': 'clock', 'tiempo': 'clock timer', 'calendario': 'calendar', 'fecha': 'calendar',
    'imagen': 'image', 'foto': 'camera image', 'camara': 'camera', 'musica': 'music', 'video': 'video', 'telefono': 'phone', 'mapa': 'map',
    'ubicacion': 'map pin', 'lugar': 'map pin', 'lapiz': 'pencil', 'editar': 'pencil', 'papelera': 'trash', 'basura': 'trash', 'borrar': 'trash eraser',
    'campana': 'bell', 'aviso': 'bell alert', 'alerta': 'alert triangle', 'ayuda': 'help circle', 'pregunta': 'help circle', 'informacion': 'info',
    'empresa': 'building', 'edificio': 'building', 'oficina': 'building briefcase', 'tienda': 'store', 'carrito': 'shopping cart', 'compra': 'shopping cart bag',
    'bolsa': 'bag', 'bandera': 'flag', 'etiqueta': 'tag', 'filtro': 'filter', 'menu': 'menu', 'mas': 'plus', 'menos': 'minus', 'cerrar': 'x',
    'compartir': 'share', 'descargar': 'download', 'subir': 'upload', 'copiar': 'copy', 'guardar': 'save', 'imprimir': 'printer', 'rayo': 'zap',
    'fuego': 'flame', 'sol': 'sun', 'luna': 'moon', 'agua': 'droplet', 'arbol': 'tree', 'hoja': 'leaf', 'flor': 'flower', 'planta': 'sprout leaf',
    'coche': 'car', 'auto': 'car', 'avion': 'plane', 'viaje': 'plane luggage', 'tren': 'train', 'bici': 'bike', 'bicicleta': 'bike', 'cohete': 'rocket',
    'mundo': 'globe earth', 'globo': 'globe', 'idioma': 'languages', 'datos': 'database', 'servidor': 'server', 'terminal': 'terminal',
    'ordenador': 'computer laptop', 'computadora': 'computer laptop', 'portatil': 'laptop', 'movil': 'smartphone', 'celular': 'smartphone',
    'pantalla': 'monitor', 'raton': 'mouse', 'teclado': 'keyboard', 'microfono': 'mic', 'altavoz': 'speaker volume', 'sonido': 'volume',
    'auriculares': 'headphones', 'regalo': 'gift', 'trofeo': 'trophy', 'premio': 'trophy award', 'medalla': 'medal', 'objetivo': 'target goal',
    'meta': 'target goal', 'bombilla': 'lightbulb', 'idea': 'lightbulb', 'cerebro': 'brain', 'robot': 'bot', 'magia': 'sparkles wand',
    'paleta': 'palette', 'color': 'palette', 'pincel': 'brush', 'tijeras': 'scissors', 'herramienta': 'wrench hammer', 'martillo': 'hammer',
    'maleta': 'briefcase luggage', 'trabajo': 'briefcase', 'escuela': 'school graduation', 'estudio': 'graduation book', 'salud': 'heart pulse',
    'hospital': 'hospital', 'cafe': 'coffee', 'comida': 'utensils', 'bebida': 'cup', 'juego': 'gamepad dice', 'deporte': 'trophy dumbbell',
    'pesa': 'dumbbell', 'perro': 'dog', 'gato': 'cat', 'pez': 'fish', 'pajaro': 'bird', 'ojo': 'eye', 'ver': 'eye', 'mano': 'hand',
    'pulgar': 'thumbs', 'casilla': 'square check', 'circulo': 'circle', 'cuadrado': 'square', 'triangulo': 'triangle', 'caja': 'box package',
    'paquete': 'package', 'envio': 'truck package', 'camion': 'truck', 'factura': 'receipt', 'recibo': 'receipt', 'contrato': 'file signature',
    'firma': 'signature pen', 'pluma': 'pen feather', 'texto': 'text type', 'letra': 'type', 'tabla': 'table', 'columna': 'columns',
    'fila': 'rows', 'cuadricula': 'grid', 'diseno': 'palette pen', 'capa': 'layers', 'capas': 'layers', 'red': 'network', 'wifi': 'wifi',
    'bateria': 'battery', 'energia': 'zap battery', 'enchufe': 'plug', 'luz': 'lightbulb sun', 'noche': 'moon', 'dia': 'sun', 'clima': 'cloud sun',
    'lluvia': 'cloud rain', 'nieve': 'snowflake', 'viento': 'wind', 'montana': 'mountain', 'playa': 'umbrella palmtree', 'ancla': 'anchor',
    'barco': 'ship sailboat', 'brujula': 'compass', 'casco': 'hard hat', 'corona': 'crown', 'diamante': 'gem diamond', 'joya': 'gem',
    'llama': 'flame', 'gota': 'droplet', 'iman': 'magnet', 'lupa': 'search zoom', 'pin': 'pin', 'chincheta': 'pin', 'marcador': 'bookmark',
    'historial': 'history', 'actividad': 'activity', 'pulso': 'activity pulse', 'cronometro': 'timer', 'alarma': 'alarm clock',
}
STOP = {'and', 'the', 'with', 'for', 'face', 'sign', 'symbol', 'button', 'mark', 'small', 'large', 'medium', 'light', 'dark', 'skin', 'tone', 'person'}
pair, df = {}, {}
for e in es:
    eng = en.get(e['hexcode'])
    if not eng: continue
    targets = {w for w in (set(fold(eng.get('label', '')).split()) | set(fold(t) for t in eng.get('tags', []))) if w in vocab and len(w) > 2 and w not in STOP}
    for t in targets: df[t] = df.get(t, 0) + 1
    for w in set(fold(e['label']).split()) | set(fold(t) for t in e.get('tags', [])):
        if len(w) > 2 and ' ' not in w and w not in vocab:
            for t in targets: pair[(w, t)] = pair.get((w, t), 0) + 1
best = {}
for (w, t), c in pair.items():
    best.setdefault(w, []).append((c / df[t] ** 0.5, t))
es_en = {}
for w, cands in best.items():
    cands.sort(key=lambda x: (-x[0], x[1]))
    es_en[w] = [t for sc, t in cands[:3] if sc >= cands[0][0] * 0.6]
for w, v in CORE.items():
    es_en[w] = list(dict.fromkeys(v.split() + [t for t in es_en.get(w, []) if t not in v.split()]))[:5]
es_en = {k: ' '.join(v) for k, v in sorted(es_en.items()) if v}

with open(os.path.join(out_dir, 'lucide.ts'), 'w', encoding='utf-8') as f:
    f.write(f"// GENERADO por scripts/notes-icon-sets.py: todos los iconos de Lucide (ISC) desde @iconify-json/lucide {load(iconify_dir, 'package.json')['version']}\n")
    f.write(f"// (los datos de Iconify que muestra Icônes), con etiquetas de lucide-static {load(static_dir, 'package.json')['version']} y un diccionario español → inglés sacado\n")
    f.write('// de los nombres CLDR de emojibase-data (MIT). Árboles tipados (etiqueta + atributos), nunca HTML. No editar a mano.\n')
    f.write("import type { IconNode } from '../iconData';\n\n")
    f.write('export const LUCIDE_ALL: Readonly<Record<string, readonly IconNode[]>> = {\n')
    for n in names:
        f.write(f'  {json.dumps(n)}: {json.dumps(tree(L["icons"][n]["body"]), separators=(",", ":"))},\n')
    f.write('};\n\nexport const LUCIDE_TAGS: Readonly<Record<string, string>> = {\n')
    for n in names:
        if icon_tags[n]: f.write(f'  {json.dumps(n)}: {json.dumps(icon_tags[n], ensure_ascii=False)},\n')
    f.write('};\n\nexport const ES_EN: Readonly<Record<string, string>> = {\n')
    for k, v in es_en.items():
        f.write(f'  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v)},\n')
    f.write('};\n')
print(len(rows), 'emoji ·', len(names), 'iconos ·', len(es_en), 'palabras es→en')
