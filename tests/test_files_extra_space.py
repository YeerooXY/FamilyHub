"""An imported drive shown in Files to its owner only (12 Dec 2026): his old drive, fully editable, with no quota."""
import os
import tempfile
from urllib.parse import quote

from test_files import FileBase

LONG = 'A recording with a name far longer than the hundred and twenty characters that new names may use in the Files app, kept as it was.mp4'


class ImportedDrive(FileBase):
    def setUp(self):
        drive = tempfile.TemporaryDirectory()
        self.addCleanup(drive.cleanup)
        self.drive = drive.name
        deep = os.path.join(self.drive, 'Media', *[f'level{i}' for i in range(13)])
        os.makedirs(deep)
        with open(os.path.join(deep, 'deep.txt'), 'wb') as out:
            out.write(b'deep')
        with open(os.path.join(self.drive, 'Media', LONG), 'wb') as out:
            out.write(b'long')
        with open(os.path.join(self.drive, '-dash start.txt'), 'wb') as out:
            out.write(b'dash')
        os.makedirs(os.path.join(self.drive, 'Tarolo'))
        self.files_extra = {'FILES_QUOTA': 8, 'FILES_EXTRA_SPACES': {
            'drive': {'label': 'Old drive', 'path': self.drive, 'profiles': ['sample-a']},
            'family': {'label': 'Clash', 'path': self.drive, 'profiles': ['sample-a']},
            'gone': {'label': 'Missing', 'path': os.path.join(self.drive, 'missing'), 'profiles': ['sample-a']}}}
        super().setUp()

    def list(self, client, path=''):
        return self.go(client, 'GET', f'/api/files/list?space=drive&path={quote(path)}')

    def test_only_the_listed_profile_sees_the_drive(self):
        mine = self.go(self.a, 'GET', '/api/files/list?space=mine').json
        self.assertEqual(mine['spaces'], [{'space': 'drive', 'label': 'Old drive'}])
        self.assertEqual(self.go(self.b, 'GET', '/api/files/list?space=mine').json['spaces'], [])
        self.assertEqual(self.list(self.b).status_code, 404)
        self.assertEqual(self.go(self.b, 'GET', '/api/files/download?space=drive&path=-dash%20start.txt').status_code, 404)
        self.assertEqual(self.upload('b', 'drive', 'x.txt').status_code, 404)
        self.assertEqual(sorted(e['name'] for e in self.list(self.a).json['entries']), ['-dash start.txt', 'Media', 'Tarolo'])

    def test_existing_deep_and_long_names_open(self):
        media = self.list(self.a, 'Media').json['entries']
        self.assertIn(LONG, [e['name'] for e in media])
        deep = 'Media/' + '/'.join(f'level{i}' for i in range(13))
        self.assertEqual([e['name'] for e in self.list(self.a, deep).json['entries']], ['deep.txt'])
        got = self.go(self.a, 'GET', '/api/files/download?space=drive&path=' + quote(deep + '/deep.txt'))
        self.assertEqual(got.data, b'deep')
        self.assertEqual(self.go(self.a, 'GET', '/api/files/download?space=drive&path=' + quote('Media/' + LONG)).data, b'long')
        self.assertEqual(self.go(self.a, 'GET', '/api/files/download?space=drive&path=-dash%20start.txt').data, b'dash')
        self.assertEqual(self.list(self.a, '../').status_code, 404)

    def test_fully_editable_without_the_quota(self):
        self.assertEqual(self.upload('a', 'drive', 'big.bin', data=b'x' * 64, folder='Tarolo').status_code, 201)
        self.assertEqual(self.upload('a', 'mine', 'big.bin', data=b'x' * 64).status_code, 507)
        self.assertEqual(self.call(self.a, self.ta, 'POST', '/api/files/folder', json={'space': 'drive', 'path': 'Tarolo', 'name': 'New'}).status_code, 201)
        renamed = self.call(self.a, self.ta, 'POST', '/api/files/rename', json={'space': 'drive', 'path': 'Media/' + LONG, 'name': 'Short.mp4'})
        self.assertEqual(renamed.status_code, 200)
        self.assertTrue(os.path.isfile(os.path.join(self.drive, 'Media', 'Short.mp4')))
        link = self.call(self.a, self.ta, 'POST', '/api/files/links', json={'space': 'drive', 'path': 'Media/Short.mp4', 'expires_hours': 1})
        self.assertEqual(link.status_code, 201)
        self.assertEqual(self.go(self.app.test_client(), 'GET', link.json['url'] + '/download').data, b'long')
        self.assertEqual(self.call(self.a, self.ta, 'DELETE', '/api/files?space=drive&path=Tarolo&recursive=true').status_code, 204)
        self.assertFalse(os.path.exists(os.path.join(self.drive, 'Tarolo')))
        self.assertFalse(os.path.exists(os.path.join(self.files_root, 'profiles', 'sample-a', 'Tarolo')))

    def test_bad_configuration_is_ignored(self):
        store = self.app.extensions['files']
        self.assertEqual(list(store.extra), ['drive'])
        self.assertEqual(sorted(e['name'] for e in self.go(self.a, 'GET', '/api/files/list?space=family').json['entries']), [])
