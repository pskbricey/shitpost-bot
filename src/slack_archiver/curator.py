"""Portable, loopback-only curator server. No Node runtime required."""
import argparse
from contextlib import contextmanager
from datetime import datetime
from zoneinfo import ZoneInfo
import json
import mimetypes
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .presentation import activity_posts
from .collect import NOTICES
from .media import attached_file_ids, links_in, url_key


class Store:
    def __init__(self, path, channel):
        self.path = path
        with self.connect() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS members(group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
                    ts TEXT, position INTEGER NOT NULL, PRIMARY KEY(group_id, ts));
                INSERT OR IGNORE INTO metadata VALUES('revision','0');''')
            existing = db.execute("SELECT value FROM metadata WHERE key='channel'").fetchone()
            if existing and existing[0] != channel:
                raise ValueError('This curator database belongs to another channel.')
            db.execute("INSERT OR IGNORE INTO metadata VALUES('channel',?)", (channel,))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            db.execute('PRAGMA foreign_keys=ON')
            with db:
                yield db
        finally:
            db.close()

    def read(self):
        with self.connect() as db:
            return self.state(db)

    @staticmethod
    def state(db):
        return {'revision': int(db.execute("SELECT value FROM metadata WHERE key='revision'").fetchone()[0]),
                'groups': [{'id': gid, 'name': name, 'posts': [r[0] for r in db.execute(
                    'SELECT ts FROM members WHERE group_id=? ORDER BY position', (gid,))]}
                    for gid, name in db.execute('SELECT id,name FROM groups ORDER BY position')]}

    def save(self, state, eligible):
        groups = state.get('groups')
        if not isinstance(groups, list) or len(groups) > 1000:
            raise ValueError('Invalid groups')
        ids = set()
        for group in groups:
            gid, name, posts = group['id'], group['name'], group['posts']
            if not isinstance(gid, str) or not gid or gid in ids or not isinstance(name, str) or not name.strip() or len(name) > 200:
                raise ValueError('Each group needs a unique ID and a name of 1–200 characters.')
            ids.add(gid)
            if not isinstance(posts, list) or any(not isinstance(ts, str) or ts not in eligible for ts in posts) or len(set(posts)) != len(posts):
                raise ValueError('Groups contain unknown or duplicate posts.')
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            current = self.state(db)
            if state.get('revision') != current['revision']:
                raise RuntimeError('Groups changed in another tab. Reload before editing again.')
            db.execute('DELETE FROM members')
            db.execute('DELETE FROM groups')
            for index, group in enumerate(groups):
                db.execute('INSERT INTO groups VALUES(?,?,?)', (group['id'], group['name'].strip(), index))
                db.executemany('INSERT INTO members VALUES(?,?,?)', [(group['id'], ts, i) for i, ts in enumerate(group['posts'])])
            db.execute("UPDATE metadata SET value=? WHERE key='revision'", (str(current['revision'] + 1),))
            return self.state(db)


def load_archive(path):
    data = json.loads(path.read_text())
    rows = data['messages']
    rows = list(rows.values()) if isinstance(rows, dict) else rows
    assets = {}
    root = path.parent.resolve()
    for asset in data['manifest'].get('assets', []):
        target = (root / asset['path']).resolve()
        if target.is_relative_to(root) and target.is_file():
            assets[f"{asset['kind']}/{asset['id']}"] = {'url': '/' + asset['path'], 'mime': asset['mime_type'], 'name': asset.get('original_name') or target.name}
    posts = activity_posts(data)
    eligible = {p['ts'] for p in posts}
    def enrich(row):
        keys = [f'slack_file/{fid}' for fid in attached_file_ids(row)]
        _, embedded = links_in(row)
        keys.extend(f'embedded/{url_key(url)}' for url in sorted(embedded))
        return dict(row, media=list(dict.fromkeys(k for k in keys if k in assets)), avatar=f"profile/{row.get('user')}")
    by_ts = {r['ts']: enrich(r) for r in rows}
    for post in posts:
        post.update(by_ts[post['ts']])
        thread = (data.get('threads') or {}).get(post['ts'], {})
        post['replies'] = [by_ts[ts] for ts in thread.get('reply_ids', []) if ts in by_ts and ts != post['ts']]
    zone = ZoneInfo(data['manifest'].get('timezone') or 'UTC')
    events = []
    for row in sorted(by_ts.values(), key=lambda r: float(r['ts'])):
        if not (row.get('service_notice') or row.get('subtype') in NOTICES):
            continue
        reactions = row.get('reactions') or {}
        permalink = row.get('permalink')
        events.append(dict(row, event_type=row.get('subtype') or 'notice',
            day=datetime.fromtimestamp(float(row['ts']), zone).date().isoformat(),
            omegaluls=reactions.get('omegalul', 0), charlies=reactions.get('zodiac_charlie', 0),
            total_reactions=sum(reactions.values()), reactions=reactions, replies=[],
            permalink=permalink if permalink and urlsplit(permalink).scheme == 'https' else None))
    return {'posts': posts, 'events': events, 'assets': assets, 'timezone': data['manifest'].get('timezone', 'UTC'),
            'period': [data['manifest'].get('semester_start'), data['manifest'].get('semester_end')],
            'channel': data['manifest']['channel_id']}, eligible


def serve(snapshot, database=None, port=8766):
    snapshot = snapshot.resolve()
    data, eligible = load_archive(snapshot)
    store = Store(database or snapshot.parent / 'curator.sqlite3', data['channel'])
    web = Path(__file__).parent / 'curator_web'
    if not (web / 'index.html').exists():
        raise ValueError('Build the UI first: npm --prefix curator install && npm --prefix curator run build')
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, value):
            body = json.dumps(value).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)

        def trusted(self):
            host = self.headers.get('Host', '')
            origin = self.headers.get('Origin')
            return host in {f'127.0.0.1:{port}', f'localhost:{port}'} and (not origin or origin in {f'http://127.0.0.1:{port}', f'http://localhost:{port}', 'http://127.0.0.1:5173', 'http://localhost:5173'})

        def do_GET(self):
            if not self.trusted():
                return self.reply(403, {'error': 'Local access only'})
            route = unquote(urlsplit(self.path).path)
            if route == '/api/archive':
                return self.reply(200, data)
            if route == '/api/groups':
                return self.reply(200, store.read())
            if route.startswith('/api/'):
                return self.reply(404, {'error': 'Not found'})
            root = snapshot.parent / 'media' if route.startswith('/media/') else web
            relative = route[len('/media/'):] if route.startswith('/media/') else route.lstrip('/')
            target = (root / (relative or 'index.html')).resolve()
            if not target.is_relative_to(root.resolve()) or not target.is_file():
                return self.reply(404, {'error': 'Not found'})
            self.send_response(200)
            self.send_header('Content-Type', mimetypes.guess_type(target)[0] or 'application/octet-stream')
            self.send_header('Content-Length', str(target.stat().st_size))
            self.end_headers()
            with target.open('rb') as handle:
                import shutil
                shutil.copyfileobj(handle, self.wfile)

        def do_PUT(self):
            if not self.trusted():
                return self.reply(403, {'error': 'Local access only'})
            if self.path != '/api/groups':
                return self.reply(404, {'error': 'Not found'})
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 2_000_000:
                    raise ValueError('Invalid request size')
                state = json.loads(self.rfile.read(length))
                self.reply(200, store.save(state, eligible))
            except RuntimeError as exc:
                self.reply(409, {'error': str(exc)})
            except sqlite3.Error:
                self.reply(500, {'error': 'Could not save groups to SQLite. Check disk space and database permissions.'})
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                self.reply(400, {'error': str(exc)})
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    print(f'Curator: http://127.0.0.1:{port}/\nGroups: {store.path}', flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('--database', type=Path)
    parser.add_argument('--port', type=int, default=8766)
    args = parser.parse_args()
    serve(args.snapshot, args.database, args.port)


if __name__ == '__main__':
    main()
