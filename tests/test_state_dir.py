"""Offline migration and backup tests using temporary directories and real SQLite."""
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from music_web.state import backup_state, migrate_state, state_path


class StateDirectoryTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.workspace = root / 'workspace'
        self.files = root / 'files'
        self.workspace.mkdir()
        self.files.mkdir()
        self.cfg = {'WORKSPACE': self.workspace, 'FILES_ROOT': self.files,
                    'STATE_DIR': root / 'state', 'STATE_BACKUP_DIR': root / 'backups'}

    def create_database(self, path):
        db = self.enterContext(closing(sqlite3.connect(path)))
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('CREATE TABLE sample (value TEXT)')
        db.execute("INSERT INTO sample VALUES ('committed')")
        db.commit()
        return db

    def assert_database(self, path):
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone(), ('ok',))
            self.assertEqual(db.execute('SELECT value FROM sample').fetchall(), [('committed',)])

    def test_migration_archives_originals_and_keeps_existing_state(self):
        profiles = self.workspace / '.family-profiles.json'
        profiles.write_text('{"profiles": []}', encoding='utf-8')
        audio = self.workspace / '.finished-audio'
        audio.mkdir()
        files_db = self.files / '.familyhub-files.db'
        self.create_database(files_db).close()
        activity = self.workspace / '.activity.log.2026-11-22'
        activity.write_text('entry\n', encoding='utf-8')
        genres = self.workspace / '.artist-genres.json'
        genres.write_text('{}', encoding='utf-8')
        legacy = dict(self.cfg, STATE_DIR=None)
        self.assertEqual(state_path(legacy, profiles.name), profiles)
        self.assertEqual(state_path(legacy, files_db.name), files_db)
        migrate_state(legacy)
        self.assertTrue(profiles.exists())

        rename = Path.rename

        def interrupted_publish(path, target):
            if target == state_path(self.cfg, genres.name):
                raise OSError('Interrupted before publication')
            return rename(path, target)

        with patch.object(Path, 'rename', interrupted_publish), self.assertRaises(OSError):
            migrate_state(self.cfg)
        self.assertFalse(genres.exists())
        migrate_state(self.cfg)

        for source in (profiles, files_db, activity):
            self.assertFalse(source.exists())
            self.assertTrue(source.with_name(source.name + '.moved-to-state').exists())
        self.assertEqual(state_path(self.cfg, profiles.name).read_bytes(), b'{"profiles": []}')
        self.assertEqual(state_path(self.cfg, '.artist-genres.json').read_bytes(), b'{}')
        self.assert_database(state_path(self.cfg, files_db.name))
        self.assertTrue(audio.is_dir())
        profiles.write_text('{"profiles": ["old"]}', encoding='utf-8')
        migrate_state(self.cfg)
        self.assertEqual(state_path(self.cfg, profiles.name).read_bytes(), b'{"profiles": []}')
        state_path(self.cfg, genres.name).unlink()
        migrate_state(self.cfg)
        self.assertFalse(state_path(self.cfg, genres.name).exists())

    def test_invalid_json_keeps_workspace_source(self):
        source = self.workspace / '.family-profiles.json'
        source.write_text('{', encoding='utf-8')
        with self.assertRaises(ValueError):
            migrate_state(self.cfg)
        self.assertTrue(source.exists())
        self.assertFalse(state_path(self.cfg, source.name).exists())

    def test_files_database_migration_rejects_linked_paths(self):
        name = '.familyhub-files.db'
        state = self.cfg['STATE_DIR']
        state.mkdir()
        for root in (self.files, state):
            with self.subTest(root=root):
                link = root / name
                try:
                    link.symlink_to(self.workspace / 'missing.db')
                except OSError as error:
                    self.skipTest(str(error))
                try:
                    with self.assertRaisesRegex(RuntimeError, 'files database path is linked'):
                        migrate_state(self.cfg)
                    self.assertTrue(link.is_symlink())
                finally:
                    link.unlink()

    def test_backup_copies_committed_wal_and_retains_fourteen_days(self):
        root = self.cfg['STATE_DIR']
        root.mkdir()
        db_path = root / '.word-puzzles.sqlite3'
        db = self.create_database(db_path)
        self.assertTrue(db_path.with_name(db_path.name + '-wal').exists())
        db.execute("INSERT INTO sample VALUES ('uncommitted')")
        (root / '.family-profiles.json').write_text('{}', encoding='utf-8')
        first = date(2026, 11, 1)
        for offset in range(16):
            backup_state(self.cfg, first + timedelta(days=offset))
        backups = sorted(self.cfg['STATE_BACKUP_DIR'].iterdir())
        self.assertEqual(len(backups), 14)
        self.assertEqual(backups[0].name, 'state-2026-11-03')
        self.assert_database(backups[-1] / db_path.name)
        self.assertEqual((backups[-1] / '.family-profiles.json').read_bytes(), b'{}')

    def test_backup_holds_the_shopping_list_and_the_recipes(self):
        # 25 Dec 2026: the nightly backup named its files one by one, and the shopping list was not among them.
        root = self.cfg['STATE_DIR']
        root.mkdir()
        self.create_database(root / '.groceries.sqlite3')
        self.create_database(root / '.food.sqlite3')
        self.create_database(root / '.wordle-practice.sqlite3')
        (root / '.recipe-pictures').mkdir()
        (root / '.recipe-pictures' / 'a.jpg').write_bytes(b'picture')
        backup_state(self.cfg, date(2026, 12, 25))
        copy_root = self.cfg['STATE_BACKUP_DIR'] / 'state-2026-12-25'
        self.assert_database(copy_root / '.groceries.sqlite3')
        self.assert_database(copy_root / '.food.sqlite3')
        self.assert_database(copy_root / '.wordle-practice.sqlite3')
        self.assertEqual((copy_root / '.recipe-pictures' / 'a.jpg').read_bytes(), b'picture')

    def test_an_unreadable_file_is_skipped_and_the_rest_backed_up(self):
        # 13 Dec 2026: root-owned repair copies in .playlists stopped every nightly backup.
        root = self.cfg['STATE_DIR']
        playlists = root / '.playlists' / 'owner'
        playlists.mkdir(parents=True)
        (playlists / 'kept.json').write_text('{"ok": 1}', encoding='utf-8')
        (playlists / 'locked.json.before-null-fix').write_text('{}', encoding='utf-8')
        (root / '.family-profiles.json').write_text('{}', encoding='utf-8')
        real = Path.open

        def opened(path, mode='r', *args, **kwargs):
            if path.name.endswith('.before-null-fix') and 'r' in mode:
                raise PermissionError(13, 'Permission denied', str(path))
            return real(path, mode, *args, **kwargs)

        with patch.object(Path, 'open', opened), self.assertLogs('music_web.state', 'WARNING') as logs:
            backup_state(self.cfg, date(2026, 12, 13))
        copy_root = self.cfg['STATE_BACKUP_DIR'] / 'state-2026-12-13'
        self.assertEqual((copy_root / '.playlists' / 'owner' / 'kept.json').read_text(encoding='utf-8'), '{"ok": 1}')
        self.assertFalse((copy_root / '.playlists' / 'owner' / 'locked.json.before-null-fix').exists())
        self.assertIn('locked.json.before-null-fix', logs.output[0])
