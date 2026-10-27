import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import warnings
import zipfile

SPEC = importlib.util.spec_from_file_location('font_archive', Path(__file__).resolve().parents[2] / 'scripts/extract-markdown-fonts.py')
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)

class ArchiveTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        (self.root / 'center-empty-state-build').mkdir()
        (self.root / 'tools/markdown-fonts').mkdir(parents=True)
        self.values = {}
        fonts = []
        for index in range(1000):
            font_id = f'font-{index}'
            blob = b'wOF2' + str(index).encode()
            license = b'Example fixture license'
            self.values[font_id + '.woff2'] = blob
            self.values['licenses/' + font_id + '.txt'] = license
            fonts.append({'id': font_id, 'sha256': hashlib.sha256(blob).hexdigest(), 'licenseSha256': hashlib.sha256(license).hexdigest()})
        (self.root / 'center-empty-state-build/markdown-fonts.json').write_text(json.dumps(fonts))
        existing = self.root / 'components/markdown/fonts'
        existing.mkdir(parents=True)
        (existing / 'sentinel').write_text('keep existing until archive validated')

    def tearDown(self):
        self.directory.cleanup()

    def write(self, mutation=None):
        with zipfile.ZipFile(self.root / 'tools/markdown-fonts/fonts.zip', 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            for name, content in self.values.items():
                if mutation and name == 'font-0.woff2':
                    mutation(archive, name, content)
                else:
                    archive.writestr(name, content)

    def preserved(self):
        self.assertTrue((self.root / 'components/markdown/fonts/sentinel').is_file())

    def split(self):
        archive = self.root / 'tools/markdown-fonts/fonts.zip'
        data = archive.read_bytes()
        pieces = [data[:len(data) // 2], data[len(data) // 2:]]
        parts = []
        for index, value in enumerate(pieces, 1):
            name = f'fonts.zip.part{index:02}'
            (archive.parent / name).write_bytes(value)
            parts.append({'name': name, 'size': len(value), 'sha256': hashlib.sha256(value).hexdigest()})
        (archive.parent / 'archive.json').write_text(json.dumps({'sha256': hashlib.sha256(data).hexdigest(), 'size': len(data), 'parts': parts}))
        archive.unlink()

    def test_valid_archive(self):
        self.write()
        self.assertEqual(module.extract(self.root), 1000)
        self.assertFalse((self.root / 'components/markdown/fonts/sentinel').exists())
        self.assertEqual(len(list((self.root / 'components/markdown/fonts').glob('*.woff2'))), 1000)

    def test_checksum_rejected_before_write(self):
        self.write(lambda archive, name, content: archive.writestr(name, content + b'corrupt'))
        with self.assertRaisesRegex(ValueError, 'checksum'):
            module.extract(self.root)
        self.preserved()

    def test_traversal_member_rejected(self):
        self.write(lambda archive, name, content: archive.writestr('../../escape.woff2', content))
        with self.assertRaisesRegex(ValueError, 'archive members'):
            module.extract(self.root)
        self.preserved()

    def test_duplicate_member_rejected(self):
        self.write()
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            with zipfile.ZipFile(self.root / 'tools/markdown-fonts/fonts.zip', 'a') as archive:
                archive.writestr('font-0.woff2', b'wOF2duplicate')
        with self.assertRaisesRegex(ValueError, 'archive members'):
            module.extract(self.root)
        self.preserved()

    def test_symlink_rejected(self):
        def symlink(archive, name, content):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o120777 << 16
            archive.writestr(info, content)
        self.write(symlink)
        with self.assertRaisesRegex(ValueError, 'Unsafe'):
            module.extract(self.root)
        self.preserved()

    def test_large_member_rejected(self):
        self.write(lambda archive, name, content: archive.writestr(name, b'x' * (module.MAX_MEMBER + 1)))
        with self.assertRaisesRegex(ValueError, 'Unsafe'):
            module.extract(self.root)
        self.preserved()

    def test_valid_archive_parts(self):
        self.write(); self.split()
        self.assertEqual(module.extract(self.root), 1000)

    def test_corrupt_archive_part(self):
        self.write(); self.split()
        part = self.root / 'tools/markdown-fonts/fonts.zip.part01'
        data = part.read_bytes(); part.write_bytes(data[:-1] + bytes([data[-1] ^ 255]))
        with self.assertRaisesRegex(ValueError, 'part checksum'):
            module.extract(self.root)
        self.preserved()

    def test_missing_archive_part(self):
        self.write(); self.split()
        (self.root / 'tools/markdown-fonts/fonts.zip.part02').unlink()
        with self.assertRaisesRegex(ValueError, 'Missing'):
            module.extract(self.root)
        self.preserved()

    def test_archive_part_traversal(self):
        self.write(); self.split()
        manifest = self.root / 'tools/markdown-fonts/archive.json'
        data = json.loads(manifest.read_text()); data['parts'][0]['name'] = '../outside'
        manifest.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'part metadata'):
            module.extract(self.root)
        self.preserved()

    def test_oversized_archive_part(self):
        self.write(); self.split()
        manifest = self.root / 'tools/markdown-fonts/archive.json'
        data = json.loads(manifest.read_text()); data['parts'][0]['size'] = module.MAX_PART + 1
        manifest.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'part metadata'):
            module.extract(self.root)
        self.preserved()

if __name__ == '__main__':
    unittest.main()
