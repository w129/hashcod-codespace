"""Regenerate the fixed 2000-character catalog; build verification itself stays offline.

Development prerequisites: Python FontTools + Brotli and Node.js. Downloads only
two pinned official npm tarballs, checks SHA512, then reads specific data/font files.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import unicodedata
import urllib.request

from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / '.math-acquisition'
OUT = ROOT / 'components/markdown/math-fonts'
PINS = {
    'stix': ('https://registry.npmjs.org/@fontsource/stix-two-math/-/stix-two-math-5.3.0.tgz', 'negoeozw6VSXjZMozwKRSm/dhCQT62csZcuea9I8KYqPaZq/8KbbBBrA02ZHF7AyuR5mVML/p+q0bwFuSIf2GQ=='),
    'unicode': ('https://registry.npmjs.org/@unicode/unicode-17.0.0/-/unicode-17.0.0-2.1.0.tgz', 'vin4t0thqky14tLee7x9dAQRNoCVCSQTNcm4csNyKH5cbA0fpqLQ8TJvOYyHFbYDwRTngN6curl2Ae9+YjJjtA=='),
}
COMMON = '∑∫∞√≤≥≠±×÷∏∂∇≈≡∈∉⊂⊃⊆⊇∪∩∅∀∃¬∧∨⇒⇔→←↔↦ℝℤℕℚℂℙℓℏαβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΥΦΨΩ'
LATEX = {'∑': r'\sum', '∫': r'\int', '∞': r'\infty', '√': r'\sqrt{}', '≤': r'\leq', '≥': r'\geq', '≠': r'\neq', '±': r'\pm', '×': r'\times', '÷': r'\div', '∏': r'\prod', '∂': r'\partial', '∇': r'\nabla', '≈': r'\approx', '≡': r'\equiv', '∈': r'\in', '∉': r'\notin', '⊂': r'\subset', '⊃': r'\supset', '⊆': r'\subseteq', '⊇': r'\supseteq', '∪': r'\cup', '∩': r'\cap', '∅': r'\emptyset', '∀': r'\forall', '∃': r'\exists', '¬': r'\neg', '∧': r'\land', '∨': r'\lor', '⇒': r'\Rightarrow', '⇔': r'\Leftrightarrow', '→': r'\to', '←': r'\leftarrow', '↔': r'\leftrightarrow', '↦': r'\mapsto', 'ℝ': r'\mathbb{R}', 'ℤ': r'\mathbb{Z}', 'ℕ': r'\mathbb{N}', 'ℚ': r'\mathbb{Q}', 'ℂ': r'\mathbb{C}', 'ℙ': r'\mathbb{P}', 'ℓ': r'\ell', 'ℏ': r'\hbar'}
for char, name in zip('αβγδεζηθικλμνξοπρστυφχψω', 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split()):
    LATEX[char] = '\\' + name if name != 'omicron' else 'o'
for char, name in zip('ΓΔΘΛΞΠΣΥΦΨΩ', 'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'.split()):
    LATEX[char] = '\\' + name
SPANISH = {'∑': ['sumatoria', 'suma'], '∫': ['integral'], '∞': ['infinito'], '√': ['raíz', 'raiz'], '≤': ['menor', 'igual'], '≥': ['mayor', 'igual'], '≠': ['distinto', 'desigual'], '±': ['más', 'menos'], '×': ['multiplicación', 'producto'], '÷': ['división'], 'α': ['alfa'], 'β': ['beta'], 'π': ['pi'], '∂': ['derivada', 'parcial'], '∇': ['gradiente'], '∈': ['pertenece'], '∅': ['vacío', 'vacio'], 'ℝ': ['reales'], 'ℤ': ['enteros'], 'ℕ': ['naturales'], 'ℚ': ['racionales'], 'ℂ': ['complejos']}

def fetch(which):
    url, integrity = PINS[which]
    target = CACHE / (which + '.tgz')
    data = target.read_bytes() if target.exists() else urllib.request.urlopen(url, timeout=45).read(16 * 1024 * 1024 + 1)
    if len(data) > 16 * 1024 * 1024 or base64.b64encode(hashlib.sha512(data).digest()).decode() != integrity:
        raise ValueError('Invalid pinned npm archive: ' + which)
    target.write_bytes(data)
    return tarfile.open(fileobj=io.BytesIO(data), mode='r:gz')

def read(package, name):
    item = package.getmember('package/' + name)
    if not item.isfile() or item.size > 2 * 1024 * 1024:
        raise ValueError('Invalid package member')
    return package.extractfile(item).read()

def group(cp, name):
    if 'GREEK' in name and cp < 0x1000:
        return 'Letras griegas'
    if 0x1d400 <= cp <= 0x1d7ff or 'SCRIPT' in name or 'DOUBLE-STRUCK' in name or 'FRAKTUR' in name:
        return 'Alfabetos matemáticos'
    if 0x1ee00 <= cp <= 0x1eeff:
        return 'Alfabetos matemáticos árabes'
    if 'ARROW' in name or 'HARPOON' in name:
        return 'Flechas'
    if any(term in name for term in ['TRIANGLE', 'SQUARE', 'CIRCLE', 'DIAMOND', 'ANGLE']):
        return 'Geometría'
    if any(term in name for term in ['SUBSET', 'SUPERSET', 'ELEMENT', 'UNION', 'INTERSECTION', 'SET']):
        return 'Conjuntos y lógica'
    if 0x2300 <= cp <= 0x23ff:
        return 'Delimitadores'
    if cp < 0x2200:
        return 'Notación y constantes'
    return 'Operadores y relaciones'

def main():
    CACHE.mkdir(parents=True, exist_ok=True); OUT.mkdir(parents=True, exist_ok=True)
    with fetch('unicode') as package:
        for name in ['Binary_Property/Math/code-points.mjs', 'Binary_Property/Math/ranges.mjs', 'decode-ranges.mjs']:
            target = CACHE / 'unicode' / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(read(package, name))
    result = subprocess.run(['node', '--input-type=module', '-e', "import cps from './.math-acquisition/unicode/Binary_Property/Math/code-points.mjs';console.log(JSON.stringify(cps))"], cwd=ROOT, capture_output=True, text=True, check=True, timeout=20)
    math = set(json.loads(result.stdout))
    with fetch('stix') as package:
        font_bytes = read(package, 'files/stix-two-math-latin-400-normal.woff2'); license_bytes = read(package, 'LICENSE')
    font = TTFont(io.BytesIO(font_bytes)); cmap = font.getBestCmap(); glyphs = font.getGlyphSet()
    greek = {ord(char) for char in COMMON if 0x370 <= ord(char) <= 0x3ff}
    candidates = []
    for cp in sorted(math | greek):
        name = unicodedata.name(chr(cp), '')
        if cp not in cmap or not name or unicodedata.category(chr(cp))[0] in ('M', 'C', 'Z'):
            continue
        pen = RecordingPen(); glyphs[cmap[cp]].draw(pen)
        if not any(command in ('lineTo', 'curveTo', 'qCurveTo', 'addComponent') for command, _ in pen.value):
            continue
        candidates.append(cp)
    ordered = list(dict.fromkeys([ord(char) for char in COMMON if ord(char) in candidates] + candidates))[:2000]
    if len(ordered) != 2000:
        raise ValueError('Not enough real mathematical glyphs')
    catalog = []
    for cp in ordered:
        char = chr(cp); name = unicodedata.name(char); category = group(cp, name)
        item = {'id': 'u-' + format(cp, 'X'), 'char': char, 'codepoint': 'U+' + format(cp, '04X'), 'name': name, 'category': category, 'keywords': list(dict.fromkeys(SPANISH.get(char, []) + [category.lower()])), 'sourceProperty': 'Math' if cp in math else 'Greek mathematical notation', 'glyph': cmap[cp]}
        if char in LATEX:
            item['latex'] = LATEX[char]
        catalog.append(item)
    (OUT / 'stix-two-math.woff2').write_bytes(font_bytes)
    (OUT / 'STIX-TWO-MATH-LICENSE.txt').write_bytes(license_bytes)
    manifest = {'family': 'STIX Two Math', 'cssFamily': 'HashcodMathSymbols', 'package': '@fontsource/stix-two-math', 'version': '5.3.0', 'url': '/components/markdown/math-fonts/stix-two-math.woff2', 'size': len(font_bytes), 'sha256': hashlib.sha256(font_bytes).hexdigest(), 'license': 'OFL-1.1', 'licenseFile': '/components/markdown/math-fonts/STIX-TWO-MATH-LICENSE.txt', 'licenseSha256': hashlib.sha256(license_bytes).hexdigest(), 'unicodeVersion': '17.0.0', 'unicodePackage': '@unicode/unicode-17.0.0@2.1.0', 'namedByUnicodeVersion': unicodedata.unidata_version, 'glyphCount': len(cmap), 'catalogCount': len(catalog)}
    (ROOT / 'center-empty-state-build/math-symbols.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (ROOT / 'center-empty-state-build/math-symbol-fonts.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    ranges = ','.join('U+' + format(cp, 'X') for cp in sorted(ordered))
    license_text = license_bytes.decode('utf-8')
    if '*/' in license_text:
        raise ValueError('License cannot be embedded in a CSS comment')
    css = '/*! STIX Two Math 5.3.0. Original font is unmodified.\n' + license_text + '\n*/\n@font-face{font-family:HashcodMathSymbols;src:url("/components/markdown/math-fonts/stix-two-math.woff2?v=' + manifest['sha256'][:12] + '") format("woff2");font-weight:400;font-style:normal;font-display:swap;unicode-range:' + ranges + '}\n.hmd-math-symbol{font-family:HashcodMathSymbols,serif;font-kerning:normal;font-variant-ligatures:normal}\n'
    (ROOT / 'center-empty-state-build/math-symbols.css').write_text(css, encoding='utf-8')
    font.close()
    print('PASS: 2000 unique assigned mathematical characters with nonempty original STIX glyphs; ' + str(len(font_bytes)) + ' WOFF2 bytes')

if __name__ == '__main__':
    main()
