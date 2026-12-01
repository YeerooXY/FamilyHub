#!/usr/bin/env python3
"""Fails unless a UI task shows it used the catalogue: python scripts/check-references.py docs/references/<task>.md

The file must list at least 3 real catalogue screens, each as three lines:

    - app: Spotify
      file: media/apps/<id>/<name>.webp          (path inside the catalogue, or the absolute path find-references.py printed)
      took: the queue opens as a sheet over the current song, one row per song, drag handles on the right

and the worker must have run scripts/find-references.py at least twice (recorded in .local/references/log.jsonl).
"""
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MINIMUM_SCREENS, MINIMUM_SEARCHES, MINIMUM_WORDS = 3, 2, 8


def catalogue():
    for candidate in (os.environ.get('UI_CATALOGUE'), ROOT.parent / 'ui-catalogue', ROOT.parents[1] / 'ui-catalogue',
                      Path.home() / 'Projects' / 'ui-catalogue'):
        if candidate and (Path(candidate) / 'data' / 'screens.jsonl').is_file():
            return Path(candidate)
    sys.exit('UI catalogue not found. Set UI_CATALOGUE.')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    path = Path(sys.argv[1])
    if not path.is_file():
        sys.exit(f'{path} is missing: list the catalogue screens you used.')
    base = catalogue()
    known = set()
    with open(base / 'data' / 'screens.jsonl', encoding='utf-8') as lines:
        known = {json.loads(line)['file'] for line in lines}
    entries = re.findall(r'^\s*-\s*app:\s*(.+?)\s*\n\s*file:\s*(.+?)\s*\n\s*took:\s*(.+?)\s*$', path.read_text(encoding='utf-8'), re.M)
    problems, valid = [], 0
    for app, file, took in entries:
        relative = file.replace('\\', '/')
        marker = 'media/apps/'
        relative = relative[relative.index(marker):] if marker in relative else relative
        if relative not in known:
            problems.append(f'{file}: not a screen in the catalogue')
        elif len(took.split()) < MINIMUM_WORDS:
            problems.append(f'{file}: "took" needs at least {MINIMUM_WORDS} words that say what you took from it')
        else:
            valid += 1
    if valid < MINIMUM_SCREENS:
        problems.append(f'{valid} valid screens listed, {MINIMUM_SCREENS} needed')
    log = ROOT / '.local' / 'references' / 'log.jsonl'
    searches = sum(1 for _ in open(log, encoding='utf-8')) if log.is_file() else 0
    if searches < MINIMUM_SEARCHES:
        problems.append(f'{searches} searches recorded, run scripts/find-references.py at least {MINIMUM_SEARCHES} times')
    if problems:
        sys.exit('Reference check failed:\n- ' + '\n- '.join(problems))
    print(f'Reference check passed: {valid} screens, {searches} searches.')


if __name__ == '__main__':
    main()
