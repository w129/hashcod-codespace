import importlib.util
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('minired_serve', Path(__file__).resolve().parents[1] / 'minired-runtime/serve.py')
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)

class PrivateKeyTests(unittest.TestCase):
    def test_concurrent_initializers_share_complete_key(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'key'
            with patch.dict(os.environ, {'HASHCOD_MINIRED_INTERNAL_KEY_FILE': str(path), 'HASHCOD_MINIRED_INTERNAL_KEY': ''}):
                with ThreadPoolExecutor(max_workers=12) as pool:
                    keys = list(pool.map(lambda _: serve.internal_key(), range(50)))
                self.assertEqual(len(set(keys)), 1)
                self.assertEqual(len(keys[0]), 64)

    def test_created_private_and_reused(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'key'
            with patch.dict(os.environ, {'HASHCOD_MINIRED_INTERNAL_KEY_FILE': str(path), 'HASHCOD_MINIRED_INTERNAL_KEY': ''}):
                first = serve.internal_key()
                self.assertEqual(first, serve.internal_key())
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(len(first), 64)

    def test_public_file_rejected_without_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'key'
            path.write_text('a' * 64)
            path.chmod(0o644)
            with patch.dict(os.environ, {'HASHCOD_MINIRED_INTERNAL_KEY_FILE': str(path), 'HASHCOD_MINIRED_INTERNAL_KEY': ''}):
                with self.assertRaises(ValueError):
                    serve.internal_key()
            self.assertEqual(path.read_text(), 'a' * 64)

    def test_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'target'
            target.write_text('a' * 64)
            path = Path(directory) / 'key'
            path.symlink_to(target)
            with patch.dict(os.environ, {'HASHCOD_MINIRED_INTERNAL_KEY_FILE': str(path), 'HASHCOD_MINIRED_INTERNAL_KEY': ''}):
                with self.assertRaises(OSError):
                    serve.internal_key()
            self.assertEqual(target.read_text(), 'a' * 64)

class TlsTests(unittest.TestCase):
    """El salto plataforma → runtime va por HTTPS: certificado propio para 127.0.0.1, creado una sola vez, clave privada 0600."""

    def test_certificate_created_once_and_private(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {'HASHCOD_MINIRED_TLS_DIR': directory}):
                with ThreadPoolExecutor(max_workers=8) as pool:
                    paths = list(pool.map(lambda _: serve.ensure_tls(), range(16)))
                self.assertEqual(len(set(paths)), 1, 'los arranques simultáneos comparten el mismo certificado')
                cert, key = paths[0]
                self.assertEqual(Path(key).stat().st_mode & 0o777, 0o600)
                first = Path(cert).read_bytes()
                serve.ensure_tls()
                self.assertEqual(first, Path(cert).read_bytes(), 'no se regenera si ya existe')
                import ssl
                context = ssl.create_default_context(cafile=cert)   # el certificado es su propia CA: así lo verifica la plataforma
                self.assertTrue(context.get_ca_certs())

    def test_check_ready_speaks_https_only(self):
        self.assertTrue(serve.RUNTIME_URL.startswith('https://127.0.0.1:8098'))


if __name__ == '__main__':
    unittest.main()
