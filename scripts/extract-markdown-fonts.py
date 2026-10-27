"""Expand the committed font archive only after every member passes its manifest hash."""
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import stat
import sys
import tempfile
import zipfile

MAX_ARCHIVE = 100 * 1024 * 1024
MAX_MEMBER = 1024 * 1024
MAX_PART = 5 * 1024 * 1024

def archive_source(root):
    directory = root / 'tools/markdown-fonts'
    archive = directory / 'fonts.zip'
    if archive.is_file():
        if archive.stat().st_size > MAX_ARCHIVE:
            raise ValueError('Font archive too large')
        return archive
    manifest = directory / 'archive.json'
    if manifest.stat().st_size > 10240:
        raise ValueError('Archive manifest too large')
    meta = json.loads(manifest.read_text(encoding='utf-8'))
    if not isinstance(meta, dict) or type(meta.get('size')) is not int or not 0 < meta['size'] <= MAX_ARCHIVE or not re.fullmatch(r'[a-f0-9]{64}', meta.get('sha256', '')):
        raise ValueError('Invalid archive manifest')
    parts = meta.get('parts')
    if not isinstance(parts, list) or not 1 <= len(parts) <= 8:
        raise ValueError('Invalid archive parts')
    buffers = []
    for index, part in enumerate(parts, 1):
        if not isinstance(part, dict) or part.get('name') != f'fonts.zip.part{index:02}' or type(part.get('size')) is not int or not 0 < part['size'] <= MAX_PART or not re.fullmatch(r'[a-f0-9]{64}', part.get('sha256', '')):
            raise ValueError('Invalid archive part metadata')
        file = directory / part['name']
        if not file.is_file() or file.stat().st_size != part['size']:
            raise ValueError('Missing or invalid archive part: ' + part['name'])
        data = file.read_bytes()
        if hashlib.sha256(data).hexdigest() != part['sha256']:
            raise ValueError('Archive part checksum mismatch: ' + part['name'])
        buffers.append(data)
    if sum(map(len, buffers)) != meta['size']:
        raise ValueError('Archive size mismatch')
    data = b''.join(buffers)
    if hashlib.sha256(data).hexdigest() != meta['sha256']:
        raise ValueError('Archive checksum mismatch')
    return io.BytesIO(data)

def extract(root):
    fonts = json.loads((root / 'center-empty-state-build/markdown-fonts.json').read_text(encoding='utf-8'))
    if len(fonts) != 1000:
        raise ValueError('Expected exactly 1000 font families')
    expected = {}
    for font in fonts:
        font_id = font['id']
        if not font_id or any(char not in 'abcdefghijklmnopqrstuvwxyz0123456789-' for char in font_id):
            raise ValueError('Invalid font id')
        expected[font_id + '.woff2'] = font['sha256']
        expected['licenses/' + font_id + '.txt'] = font['licenseSha256']
    if len(expected) != 2000:
        raise ValueError('Duplicate font ids')
    archive = archive_source(root)
    content = {}
    with zipfile.ZipFile(archive) as package:
        members = package.infolist()
        if len(members) != len(expected) or {item.filename for item in members} != set(expected):
            raise ValueError('Unexpected or duplicate archive members')
        if sum(item.file_size for item in members) > MAX_ARCHIVE:
            raise ValueError('Font archive expansion too large')
        for item in members:
            kind = stat.S_IFMT(item.external_attr >> 16)
            if item.is_dir() or kind not in (0, stat.S_IFREG) or item.flag_bits & 1 or item.file_size > MAX_MEMBER:
                raise ValueError('Unsafe font archive member')
            value = package.read(item)
            if hashlib.sha256(value).hexdigest() != expected[item.filename]:
                raise ValueError('Font archive checksum mismatch: ' + item.filename)
            if item.filename.endswith('.woff2') and value[:4] != b'wOF2':
                raise ValueError('Invalid WOFF2 font')
            content[item.filename] = value
    destination = root / 'components/markdown/fonts'
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix='.markdown-fonts-', dir=destination.parent))
    try:
        for name, value in content.items():
            output = temporary / name
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(value)
        if destination.exists():
            shutil.rmtree(destination)
        temporary.replace(destination)
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)
    return len(fonts)

if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
    print('Extracted', extract(root), 'verified self-hosted font families')
