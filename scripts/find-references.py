#!/usr/bin/env python3
"""Searches the UI catalogue (66,846 captioned app screens) and builds one contact sheet of the matches.

    python scripts/find-references.py "queue bottom sheet" --apps Spotify,"Apple Music" --limit 8
    python scripts/find-references.py "choose favorite artists" --out .local/references/artists.png

Every word must appear in the screen's caption; when nothing matches, the best partial matches are shown. The
sheet is written under .local/references/ (never committed: the images belong to the apps' makers) and every
search is appended to .local/references/log.jsonl so a review can see that the catalogue was used.
Set UI_CATALOGUE to the catalogue folder if it is not next to the repository.
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES = (os.environ.get('UI_CATALOGUE'), ROOT.parent / 'ui-catalogue', ROOT.parents[1] / 'ui-catalogue',
              Path.home() / 'Projects' / 'ui-catalogue')


def catalogue():
    for candidate in CANDIDATES:
        if candidate and (Path(candidate) / 'data' / 'screens.jsonl').is_file():
            return Path(candidate)
    sys.exit('UI catalogue not found. Clone it and set UI_CATALOGUE to its folder.')


def search(base, words, apps, limit):
    wanted = {app.casefold() for app in apps}
    scored = []
    with open(base / 'data' / 'screens.jsonl', encoding='utf-8') as lines:
        for line in lines:
            row = json.loads(line)
            if wanted and row['app'].casefold() not in wanted:
                continue
            caption = row['caption'].casefold()
            hits = sum(word in caption for word in words)
            if hits:
                scored.append((hits, -row['position'], row))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    full = [row for hits, _, row in scored if hits == len(words)]
    return (full or [row for _, _, row in scored])[:limit], bool(full)


def sheet(base, rows, target):
    from PIL import Image, ImageDraw
    width, columns = 300, 4
    tiles = []
    for index, row in enumerate(rows, 1):
        image = Image.open(base / row['file']).convert('RGB')
        image.thumbnail((width, 640))
        tile = Image.new('RGB', (width, image.height + 22), (16, 18, 28))
        tile.paste(image, ((width - image.width) // 2, 22))
        ImageDraw.Draw(tile).text((6, 5), f"{index}  {row['app']}", fill=(255, 190, 60))
        tiles.append(tile)
    rows_needed = (len(tiles) + columns - 1) // columns
    heights = [max(t.height for t in tiles[r * columns:(r + 1) * columns]) for r in range(rows_needed)]
    canvas = Image.new('RGB', (columns * width, sum(heights)), (8, 10, 18))
    y = 0
    for r in range(rows_needed):
        for c, tile in enumerate(tiles[r * columns:(r + 1) * columns]):
            canvas.paste(tile, (c * width, y))
        y += heights[r]
    target.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('query')
    parser.add_argument('--apps', default='', help='comma separated app names, for example Spotify,"Apple Music"')
    parser.add_argument('--limit', type=int, default=8)
    parser.add_argument('--out', default='')
    args = parser.parse_args()
    base = catalogue()
    words = [word.casefold() for word in args.query.split() if word]
    apps = [app.strip() for app in args.apps.split(',') if app.strip()]
    rows, exact = search(base, words, apps, max(1, min(args.limit, 24)))
    if not rows:
        sys.exit('No screens match. Try fewer or different words.')
    stamp = time.strftime('%Y%m%d-%H%M%S')
    slug = '-'.join(words)[:40] or 'search'
    target = Path(args.out) if args.out else ROOT / '.local' / 'references' / f'{stamp}-{slug}.png'
    sheet(base, rows, target)
    print(('All words matched.' if exact else 'No screen has every word; best partial matches:'))
    for index, row in enumerate(rows, 1):
        print(f"{index:2}. {row['app']} | {row['caption']}\n    file: {(base / row['file'])}")
    print(f'\nContact sheet (open it and look at it): {target}')
    log = ROOT / '.local' / 'references' / 'log.jsonl'
    log.parent.mkdir(parents=True, exist_ok=True)
    with open(log, 'a', encoding='utf-8') as handle:
        handle.write(json.dumps({'at': stamp, 'query': args.query, 'apps': apps, 'sheet': str(target),
                                 'files': [row['file'] for row in rows]}) + '\n')


if __name__ == '__main__':
    main()
