#!/usr/bin/env python3
"""Control de versiones de Hashcod Codespace (version.json, docs/VERSIONS.md).

Cada cambio que llega a main sube la versión y queda anotado en el historial que muestra la insignia de la página de comienzo.

    python3 scripts/release-version.py fix "Título" "Qué cambió" ["Otro cambio" ...]
    python3 scripts/release-version.py feature "Título" "Qué cambió" ...
    python3 scripts/release-version.py major "Título" "Qué cambió" ...
    python3 scripts/release-version.py show

fix sube el último número (200.10.9 → 200.10.10), feature el del medio (→ 200.11.0) y major el primero (→ 201.0.0).
--pre marca la versión como prueba previa (insignia «pre»). --file elige otro version.json (para pruebas).
"""
import argparse
import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEMVER = re.compile(r'^(\d+)\.(\d+)\.(\d+)$')
KEEP = 50  # entradas del historial que se guardan


def bump(version, level):
    m = SEMVER.match(version)
    if not m:
        sys.exit(f'versión no válida en version.json: {version!r}')
    major, minor, patch = (int(x) for x in m.groups())
    if level == 'major':
        return f'{major + 1}.0.0'
    if level == 'feature':
        return f'{major}.{minor + 1}.0'
    return f'{major}.{minor}.{patch + 1}'


def main():
    ap = argparse.ArgumentParser(description='Sube la versión de Hashcod Codespace y anota el cambio.')
    ap.add_argument('level', choices=['fix', 'feature', 'major', 'show'])
    ap.add_argument('title', nargs='?')
    ap.add_argument('changes', nargs='*')
    ap.add_argument('--pre', action='store_true', help='versión de prueba previa')
    ap.add_argument('--file', default=os.path.join(ROOT, 'version.json'))
    args = ap.parse_args()

    with open(args.file, encoding='utf-8') as fh:
        data = json.load(fh)
    if args.level == 'show':
        print(data['version'])
        return
    title = (args.title or '').strip()
    changes = [c.strip() for c in args.changes if c.strip()]
    if not title or not changes:
        sys.exit('falta el título o al menos un cambio: release-version.py fix "Título" "Qué cambió"')
    if len(title) > 120 or any(len(c) > 300 for c in changes):
        sys.exit('título hasta 120 caracteres y cada cambio hasta 300')

    new = bump(data['version'], args.level)
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')
    channel = 'pre' if args.pre else 'stable'
    entry = {'version': new, 'channel': channel, 'publishedAt': now, 'title': title, 'changes': changes}
    data.update(version=new, channel=channel, publishedAt=now)
    data['history'] = [entry] + list(data.get('history', []))[:KEEP - 1]

    tmp = args.file + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    os.replace(tmp, args.file)
    print(new)


if __name__ == '__main__':
    main()
