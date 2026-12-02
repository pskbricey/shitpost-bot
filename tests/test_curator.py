import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.curator import Store, load_archive


class CuratorTests(unittest.TestCase):
    def test_groups_persist_order_and_conflicts(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'groups.sqlite3'
            store = Store(path, 'channel')
            state = store.save({'revision': 0, 'groups': [
                {'id': 'b', 'name': 'Special', 'posts': ['2', '1']},
                {'id': 'a', 'name': 'Other', 'posts': ['1']}]}, {'1', '2'})
            self.assertEqual(Store(path, 'channel').read(), state)
            self.assertEqual(state['groups'][0]['posts'], ['2', '1'])
            with self.assertRaises(RuntimeError):
                store.save({'revision': 0, 'groups': []}, {'1', '2'})
            invalid = {'revision': 1, 'groups': [{'id': 'a', 'name': 'No', 'posts': ['missing']}]}
            with self.assertRaises(ValueError):
                store.save(invalid, {'1', '2'})
            self.assertEqual(store.read(), state)
            state['groups'][0]['posts'] = ['1']
            state['groups'][0]['name'] = 'Renamed'
            state['groups'].reverse()
            saved = store.save(state, {'1', '2'})
            self.assertEqual(saved['groups'][1]['name'], 'Renamed')
            self.assertEqual(saved['groups'][1]['posts'], ['1'])
            saved['groups'] = []
            self.assertEqual(store.save(saved, {'1', '2'})['groups'], [])
            with self.assertRaises(ValueError):
                Store(path, 'different-channel')

    def test_channel_pool_and_thread_context(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'archive.json'
            path.write_text(json.dumps({'manifest': {'channel_id': 'C', 'timezone': 'UTC'},
                'messages': [
                    {'ts': '1.0', 'user': 'U', 'text': 'Root'},
                    {'ts': '2.0', 'user': 'U', 'text': 'Reply', 'thread_ts': '1.0'},
                    {'ts': '3.0', 'user': 'U', 'text': 'Broadcast', 'thread_ts': '1.0', 'shared_to_channel': True}],
                'threads': {'1.0': {'reply_ids': ['2.0', '3.0']}}}))
            data, eligible = load_archive(path)
            self.assertEqual(eligible, {'1.0', '3.0'})
            self.assertEqual([r['ts'] for r in data['posts'][0]['replies']], ['2.0', '3.0'])

    def test_events_are_deduplicated_and_never_group_eligible(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'archive.json'
            leave = {'ts': '2.0', 'user': 'U', 'name': 'Author',
                     'text': '<@U> has left the channel', 'subtype': 'channel_leave',
                     'service_notice': True, 'reactions': {'omegalul': 1}}
            path.write_text(json.dumps({'manifest': {'channel_id': 'C', 'timezone': 'America/New_York'},
                'messages': [{'ts': '1.0', 'user': 'U', 'text': 'Root'}, leave, leave,
                             {'ts': '3.0', 'subtype': 'channel_join', 'text': 'joined', 'user': 'V'}]}))
            data, eligible = load_archive(path)
            self.assertEqual(eligible, {'1.0'})
            self.assertEqual([event['ts'] for event in data['events']], ['2.0', '3.0'])
            self.assertEqual(data['events'][0]['text'], leave['text'])
            self.assertEqual(data['events'][0]['omegaluls'], 1)
            self.assertEqual(data['events'][0]['day'], '1969-12-31')
            store = Store(Path(directory) / 'groups.sqlite3', 'C')
            with self.assertRaises(ValueError):
                store.save({'revision': 0, 'groups': [{'id': 'g', 'name': 'No notices', 'posts': ['2.0']}]}, eligible)
