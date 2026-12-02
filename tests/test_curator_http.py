"""Run explicitly: python -m unittest discover -s tests -p test_curator_http.py.

The HTTP test needs permission to bind a loopback socket.
"""
import json
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class CuratorHTTPTests(unittest.TestCase):
    def test_production_api_persistence_and_media(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'media').mkdir()
            (root / 'media' / 'image.png').write_bytes(b'archived-image')
            snapshot = root / 'archive.json'
            snapshot.write_text(json.dumps({'manifest': {'channel_id': 'C', 'assets': [
                {'kind': 'slack_file', 'id': 'F', 'path': 'media/image.png', 'mime_type': 'image/png'}]},
                'messages': [{'ts': '1.0', 'user': 'U', 'name': 'Author', 'text': 'Post'}]}))
            with socket.socket() as probe:
                try:
                    probe.bind(('127.0.0.1', 0))
                except PermissionError:
                    self.skipTest('Loopback binding unavailable in this sandbox')
                port = probe.getsockname()[1]
            process = subprocess.Popen([sys.executable, '-m', 'slack_archiver.curator', str(snapshot), '--port', str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            base = f'http://127.0.0.1:{port}'
            def fetch(path, state=None):
                request = Request(base + path, data=json.dumps(state).encode() if state else None,
                                  method='PUT' if state else 'GET', headers={'Content-Type': 'application/json'})
                with urlopen(request, timeout=3) as response:
                    return response.read()
            try:
                for _ in range(50):
                    try:
                        state = json.loads(fetch('/api/groups'))
                        break
                    except URLError:
                        if process.poll() is not None:
                            self.fail('Curator exited before serving')
                        time.sleep(.05)
                else:
                    self.fail('Curator did not start')
                self.assertIn(b'type="module"', fetch('/'))
                archive = json.loads(fetch('/api/archive'))
                asset = archive['assets']['slack_file/F']
                self.assertEqual(fetch(asset['url']), b'archived-image')
                state['groups'] = [{'id': 'g', 'name': 'Curated', 'posts': ['1.0']}]
                saved = json.loads(fetch('/api/groups', state))
                self.assertEqual(json.loads(fetch('/api/groups')), saved)
                with self.assertRaises(HTTPError) as conflict:
                    fetch('/api/groups', state)
                self.assertEqual(conflict.exception.code, 409)
                with self.assertRaises(HTTPError) as traversal:
                    fetch('/media/../curator.sqlite3')
                self.assertEqual(traversal.exception.code, 404)
            finally:
                process.terminate()
                process.wait(timeout=5)
