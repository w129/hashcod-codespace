"""python -m hashcod_constancia HC-2026-000001 [--base https://…]  |  --file X.jsonld --did did.json"""
import argparse
import json
import sys

from . import verify_bytes, verify_constancia


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog='hashcod-constancia', description='Verifica una constancia Hashcod sin depender de la plataforma.')
    p.add_argument('number', nargs='?', help='HC-AAAA-NNNNNN')
    p.add_argument('--base', default='https://hashcodcodespace.dev')
    p.add_argument('--file', help='credencial .jsonld descargada')
    p.add_argument('--did', help='did.json del emisor (con --file)')
    a = p.parse_args(argv)
    try:
        if a.file:
            if not a.did:
                p.error('--file necesita --did')
            with open(a.file, 'rb') as f, open(a.did, 'rb') as d:
                out = verify_bytes(f.read(), json.load(d))
        elif a.number:
            out = verify_constancia(a.number, a.base)
        else:
            p.error('indica un número HC-… o --file')
    except (OSError, ValueError) as e:
        print('✗ ' + str(e), file=sys.stderr)
        return 2
    if out['ok']:
        print('✓ Firma válida (%s)\n  Huella SHA-512: %s' % (out['verificationMethod'], out['fingerprint']))
        return 0
    print('✗ No válida: ' + out['reason'] + (' (los bytes no son la credencial canónica)' if out.get('bytesCanonical') is False else ''))
    return 1


if __name__ == '__main__':
    sys.exit(main())
