"""No source file grows past 500 lines. Files that are already longer may not get longer, and shrink toward 500.

When you split a file, lower its entry here (or delete the entry once the file is 500 lines or fewer).
New files start at 500 lines or fewer."""
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIMIT = 500
EXTENSIONS = ('.py', '.js', '.cs', '.razor', '.css', '.ps1')
SKIPPED = ('tests/', '.local/', 'wordle_data/', '/bin/', '/obj/', '.Tests/')

# Largest allowed line count for files that are still over the limit. Only ever lower these.
CEILINGS = {
    'clients/FamilyHub.App/wwwroot/movies.js': 5799,
    'music_web/__init__.py': 4416,
    'clients/FamilyHub.App/Components/Pages/Music.razor': 2727,
    'clients/FamilyHub.App/Services/MusicSession.cs': 2329,
    'music_web/static/app.js': 2019,
    'clients/FamilyHub.App/wwwroot/movie-player-ui.js': 1728,
    'clients/FamilyHub.App/Services/MusicPlayer.cs': 1679,
    'music_web/static/shell.css': 1488,
    'scripts/music-intake.py': 1487,
    'clients/FamilyHub.App/wwwroot/app.js': 1217,
    'clients/FamilyHub.App/Components/DailyWordle.razor': 1160,
    'clients/FamilyHub.App/wwwroot/app-native.css': 1003,
    'clients/FamilyHub.App/wwwroot/movie-releases.js': 943,
    'music_web/wordle.py': 930,
    'clients/FamilyHub.App/wwwroot/files.js': 886,
    'clients/FamilyHub.App/Components/CatalogueReviewPanel.razor': 835,
    'music_web/source_quality.py': 803,
    'music_web/audio_tracks.py': 794,
    'music_web/playlist_preparation.py': 768,
    'clients/FamilyHub.App/Components/ServerStats.razor': 740,
    'clients/FamilyHub.App/wwwroot/movies-continue.css': 723,
    'clients/FamilyHub.App/wwwroot/movie-player.css': 713,
    'clients/FamilyHub.Client.Core/FamilyHubApi.cs': 648,
    'clients/FamilyHub.App/wwwroot/movies-title-pages.css': 636,
    'music_web/movie_import.py': 597,
    'music_web/files.py': 588,
    'music_web/catalogue_review.py': 580,
    'music_web/resources.py': 569,
    'music_web/movie_catalogue.py': 568,
    'clients/FamilyHub.App/Platforms/Android/PlaybackControls.cs': 558,
    'clients/FamilyHub.App/wwwroot/daily-wordle.css': 532,
    'music_web/movie_subtitles.py': 523,
    'music_web/movie_media.py': 507,
}


def source_files():
    names = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split('\n')
    for name in names:
        if name.endswith(EXTENSIONS) and not any(part in name for part in SKIPPED) and (ROOT / name).is_file():
            yield name


class FileSizes(unittest.TestCase):
    def test_no_file_grows_past_its_limit(self):
        problems = []
        for name in source_files():
            count = len((ROOT / name).read_text(encoding='utf-8', errors='replace').splitlines())
            ceiling = CEILINGS.get(name, LIMIT)
            if count > ceiling:
                problems.append(f'{name} has {count} lines; the limit is {ceiling}. Split it into modules.')
            elif name in CEILINGS and count <= LIMIT:
                problems.append(f'{name} is down to {count} lines: remove it from CEILINGS.')
            elif name in CEILINGS and count < ceiling:
                problems.append(f'{name} shrank to {count} lines: lower its ceiling from {ceiling} to {count}.')
        self.assertEqual(problems, [])

    def test_ceilings_name_real_files(self):
        existing = set(source_files())
        self.assertEqual(sorted(name for name in CEILINGS if name not in existing), [])


if __name__ == '__main__':
    unittest.main()
