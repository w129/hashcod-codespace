import hashlib
import io
import unittest
import urllib.error
from unittest.mock import patch, call
import install_presenterm as installer

URL = 'https://github.com/mfontanini/presenterm/releases/download/v0.16.1/example.tar.gz'
DATA = b'verified fixture'
DIGEST = hashlib.sha256(DATA).hexdigest()

def http_error(code):
    return urllib.error.HTTPError(URL, code, 'test', {}, io.BytesIO(b''))

class DownloadTests(unittest.TestCase):
    def test_expired_redirect_recovers(self):
        with patch.object(installer.urllib.request, 'urlopen', side_effect=[http_error(618), io.BytesIO(DATA)]) as request, patch.object(installer.time, 'sleep') as sleep:
            self.assertEqual(installer.download_release(URL, DIGEST), DATA)
            urls = [c.args[0].full_url for c in request.call_args_list]
            self.assertEqual(len(set(urls)), 2)
            self.assertTrue(all(u.startswith(URL+'?download_nonce=') for u in urls))
            self.assertEqual(request.call_args.args[0].get_header('Cache-control'), 'no-cache, no-store, max-age=0')
            sleep.assert_called_once_with(1)

    def test_repeated_failure_is_bounded(self):
        with patch.object(installer.urllib.request, 'urlopen', side_effect=[http_error(618) for _ in range(5)]) as request, patch.object(installer.time, 'sleep') as sleep:
            with self.assertRaisesRegex(RuntimeError, 'after 5 attempts'):
                installer.download_release(URL, DIGEST)
            self.assertEqual(request.call_count, 5)
            self.assertEqual(sleep.call_args_list, [call(1),call(2),call(4),call(8)])

    def test_transient_network_error(self):
        with patch.object(installer.urllib.request, 'urlopen', side_effect=[urllib.error.URLError('timeout'), io.BytesIO(DATA)]), patch.object(installer.time, 'sleep'):
            self.assertEqual(installer.download_release(URL, DIGEST), DATA)

    def test_checksum_failure(self):
        with patch.object(installer.urllib.request, 'urlopen', return_value=io.BytesIO(b'changed')) as request:
            with self.assertRaisesRegex(RuntimeError, 'checksum mismatch'):
                installer.download_release(URL, DIGEST)
            self.assertEqual(request.call_count, 1)

    def test_size_limit(self):
        with patch.object(installer, 'MAX_DOWNLOAD_BYTES', 4), patch.object(installer.urllib.request, 'urlopen', return_value=io.BytesIO(DATA)):
            with self.assertRaisesRegex(RuntimeError, 'size limit'):
                installer.download_release(URL, DIGEST)

    def test_not_found_fails_immediately(self):
        with patch.object(installer.urllib.request, 'urlopen', side_effect=http_error(404)) as request:
            with self.assertRaises(urllib.error.HTTPError):
                installer.download_release(URL, DIGEST)
            self.assertEqual(request.call_count, 1)

if __name__ == '__main__':
    unittest.main()
