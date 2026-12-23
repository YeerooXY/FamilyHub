"""Releases in RAR volumes: one plain video comes out, anything else stays as it is."""
from binascii import crc32
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie import release_archives as archives
from music_web.movie.movie_import_paths import plan


def listing(*entries):
    return ''.join(f'Path = {name}\nFolder = {folder}\nSize = {size}\nEncrypted = {locked}\n\n'
                   for name, size, folder, locked in entries).encode()


def volumes(name, data, size, numbered=True):
    """`data` as RAR 4 volumes of `size` bytes each, stored without compression as release groups do."""
    def block(kind, flags, body=b''):
        head = struct.pack('<BHH', kind, flags, 7 + len(body)) + body
        return struct.pack('<H', crc32(head) & 0xffff) + head

    parts = [data[at:at + size] for at in range(0, len(data), size)]
    for index, part in enumerate(parts):
        last = index == len(parts) - 1
        file = struct.pack('<IIBIIBBHI', len(part), len(data), 3, crc32(data if last else part), 0x5b970000, 29, 0x30, len(name), 0x81a4)
        yield (b'Rar!\x1a\x07\x00' + block(0x73, 1 | 0x10 * numbered | 0x100 * (not index), bytes(6))
               + block(0x74, 0x8000 | (1 if index else 0) | (0 if last else 2), file + name.encode()) + part
               + block(0x7b, 0x4000 if last else 0x4001))


class Unpack(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.row = dict(hash='A' * 40, name='Night.Signal.S02.720p.HuN-Grp', save_path='/data/downloads/complete')
        self.inside, self.extracted = {}, []
        self.enterContext(patch.object(archives, 'tool', return_value='7z'))
        self.enterContext(patch.object(archives, 'FREE_RESERVE', 0))
        self.enterContext(patch.dict(archives.broken, clear=True))
        self.enterContext(patch.object(archives.subprocess, 'run', side_effect=self.seven_zip))

    def seven_zip(self, command, **options):
        archive = Path(command[-1]).relative_to(self.root).as_posix()
        entries, data = self.inside[archive]
        if 'l' in command:
            return Mock(stdout=listing(*entries))
        self.extracted.append(archive)
        if data is None:
            raise subprocess.CalledProcessError(2, '7z')
        options['stdout'].write(data)

    def files(self, *names):
        for name in names:
            path = self.root / 'complete' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'volume')
        return [dict(name=name, size=6, progress=1, priority=1) for name in names]

    def test_a_season_gets_every_episode_and_a_second_look_reuses_them(self):
        files = self.files('Pack/E1/grp-a.part01.rar', 'Pack/E1/grp-a.part02.rar', 'Pack/Night.Signal.S02E02/grp-b.rar',
                           'Pack/Night.Signal.S02E02/grp-b.r00', 'Pack/Subs/subs.rar', 'Pack/Sample/sample.rar', 'Pack/info.nfo')
        self.inside = {
            'complete/Pack/E1/grp-a.part01.rar': ([('night.signal.s02e01.mkv', 3, '-', '-')], b'one'),
            'complete/Pack/Night.Signal.S02E02/grp-b.rar': ([('grp-b.mkv', 3, '-', '-')], b'two'),
            'complete/Pack/Subs/subs.rar': ([('subs.idx', 3, '-', '-'), ('subs.sub', 3, '-', '-')], b'no')}
        for _ in range(2):
            row, listed = archives.unpacked(self.row, files, self.root)
            shows = self.root / 'shows'
            shows.mkdir(exist_ok=True)
            entries = sorted(plan(row, listed, (self.root, self.root / 'movies', shows)), key=lambda entry: entry[3])
            self.assertEqual([(source.relative_to(self.root).as_posix(), code) for source, _, _, code in entries],
                             [(f'unpacked/{"a" * 40}/night.signal.s02e01.mkv', (2, 1)), (f'unpacked/{"a" * 40}/Night.Signal.S02E02.mkv', (2, 2))])
            self.assertEqual([source.read_bytes() for source, *_ in entries], [b'one', b'two'])
        self.assertEqual(len(self.extracted), 2)
        self.assertIn('complete/Pack/info.nfo', [file['name'] for file in listed])
        archives.forget(self.root, 'A' * 40)
        self.assertEqual(list((self.root / 'unpacked').iterdir()), [])

    def test_a_plain_video_or_a_release_without_archives_stays_as_it_is(self):
        for files in (self.files('Film.mkv', 'extra.rar'), self.files('Film.nfo')):
            self.assertEqual(archives.unpacked(self.row, files, self.root), (self.row, files))

    def test_only_one_plain_video_is_taken_out(self):
        files = self.files('film.rar')
        for entries in ([('film.mkv', 3, '-', '+')], [('film.mkv', 3, '-', '-'), ('run.exe', 3, '-', '-')], [('film.exe', 3, '-', '-')],
                        [('film.mkv', 0, '-', '-')], []):
            self.inside = {'complete/film.rar': (entries, b'one')}
            _, listed = archives.unpacked(self.row, files, self.root)
            self.assertEqual([file['name'] for file in listed], ['complete/film.rar'])
        self.assertEqual(self.extracted, [])

    def test_a_damaged_archive_leaves_nothing_behind_and_waits(self):
        files = self.files('film.rar')
        for data in (None, b'four'):
            archives.broken.clear()
            self.inside = {'complete/film.rar': ([('film.mkv', 3, '-', '-')], data)}
            for _ in range(2):
                with self.assertRaises(ValueError):
                    archives.unpacked(self.row, files, self.root)
        self.assertEqual(len(self.extracted), 2)
        self.assertEqual([path for path in (self.root / 'unpacked').rglob('*') if path.is_file()], [])


@unittest.skipUnless(shutil.which('7z') or shutil.which('7zz'), 'needs 7z')
class RealArchive(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.object(archives, 'FREE_RESERVE', 0))
        self.enterContext(patch.dict(archives.broken, clear=True))
        self.row = dict(hash='b' * 40, name='Night.Signal.2020.1080p.HuN-Grp', save_path='/data/downloads/complete')
        self.video = bytes(range(256)) * 900

    def release(self, names, inner='night.signal.mkv'):
        folder = self.root / 'complete' / 'Night'
        folder.mkdir(parents=True)
        files = []
        for name, part in zip(names, volumes(inner, self.video, 100_000, '.part' in names[0]), strict=True):
            (folder / name).write_bytes(part)
            files.append(dict(name=f'Night/{name}', size=len(part), progress=1, priority=1))
        return files

    def test_three_volumes_become_one_video(self):
        for names in (['grp.part1.rar', 'grp.part2.rar', 'grp.part3.rar'], ['grp.part01.rar', 'grp.part02.rar', 'grp.part03.rar'],
                      ['grp.rar', 'grp.r00', 'grp.r01']):
            _, listed = archives.unpacked(self.row, self.release(names), self.root)
            self.assertEqual((listed[-1]['name'], listed[-1]['size']), (f'unpacked/{"b" * 40}/grp.mkv', len(self.video)))
            self.assertEqual((self.root / listed[-1]['name']).read_bytes(), self.video)
            shutil.rmtree(self.root / 'complete')
            archives.forget(self.root, 'b' * 40)

    def test_a_path_inside_the_archive_leads_nowhere(self):
        files = self.release(['grp.part1.rar', 'grp.part2.rar', 'grp.part3.rar'], '../../../night.signal.s01e02.mkv')
        archives.unpacked(self.row, files, self.root)
        self.assertEqual(sorted(path.relative_to(self.root).as_posix() for path in self.root.rglob('*.mkv')),
                         [f'unpacked/{"b" * 40}/night.signal.s01e02.mkv'])

    def test_a_missing_volume_leaves_nothing_behind(self):
        files = self.release(['grp.part1.rar', 'grp.part2.rar', 'grp.part3.rar'])
        (self.root / 'complete/Night/grp.part2.rar').unlink()
        with self.assertRaises(ValueError):
            archives.unpacked(self.row, files, self.root)
        self.assertEqual(list(self.root.rglob('*.mkv*')), [])


if __name__ == '__main__':
    unittest.main()
