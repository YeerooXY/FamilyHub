"""List lossless upgrade proposals: downloaded FLAC tracks that match a lossy song already in the library.

Read-only. It never changes the library; the output is a list an administrator reviews.
Usage (on the server): python3 lossless-proposals.py [--library-state DIR] FOLDER [FOLDER ...]
"""
import argparse
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

DURATION_TOLERANCE = 6.0
LOSSLESS = {'flac', 'alac', 'wav', 'pcm_s16le', 'pcm_s24le'}


def normal(value):
    text = unicodedata.normalize('NFKD', str(value or '')).casefold().replace('’', "'")
    text = re.sub(r'\(.*?\)|\[.*?\]', ' ', text)  # "(Remastered 2011)", "[Deluxe]"
    return ' '.join(re.sub(r"[^\w']+", ' ', text).split())


def probe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries',
                          'stream=codec_name,sample_rate,bits_per_raw_sample:format=duration:format_tags',
                          '-of', 'json', str(path)], capture_output=True, text=True, timeout=30)
    if out.returncode:
        return None
    data = json.loads(out.stdout)
    tags = {key.casefold(): value for key, value in (data.get('format', {}).get('tags') or {}).items()}
    stream = (data.get('streams') or [{}])[0]
    return dict(tags=tags, duration=float(data['format']['duration']), codec=stream.get('codec_name'),
                rate=stream.get('sample_rate'), bits=stream.get('bits_per_raw_sample'))


def library(workspace):
    songs = {}
    for manifest in Path(workspace).glob('*/manifest.json'):
        try:
            data = json.loads(manifest.read_text(encoding='utf-8'))
            audio, record = data['audio'], data.get('import') or {}
        except (OSError, ValueError, KeyError):
            continue
        if not record.get('title'):
            continue
        songs.setdefault((normal(record.get('artist')), normal(record.get('title'))), []).append(dict(
            id=manifest.parent.name, title=record.get('title'), artist=record.get('artist'), album=record.get('album'),
            codec=audio.get('codec'), bitrate=(audio.get('bit_rate') or 0) // 1000, duration=audio['duration'],
            rate=audio.get('sample_rate')))
    return songs


def proposals(workspace, folders):
    songs = library(workspace)
    rows = []
    for folder in folders:
        for path in sorted(Path(folder).rglob('*.flac')):
            info = probe(path)
            if not info:
                continue
            tags = info['tags']
            key = (normal(tags.get('artist') or tags.get('album_artist')), normal(tags.get('title')))
            for old in songs.get(key, ()):
                if old['codec'] in LOSSLESS:
                    continue
                gap = round(info['duration'] - old['duration'], 1)
                album_ok = bool(normal(old['album'])) and (normal(old['album']) in normal(tags.get('album'))
                                                           or normal(tags.get('album')) in normal(old['album']))
                checked = any(name.startswith('accuraterip') or name.startswith('ctdb') for name in tags)
                rows.append(dict(id=old['id'], artist=old['artist'], title=old['title'], album=old['album'],
                                 old=f"{old['codec']} {old['bitrate']} kbps" + (f", {int(old['rate']) // 1000} kHz" if old['rate'] and int(old['rate']) < 32000 else ''),
                                 new=f"flac {info['bits'] or '?'}-bit {int(info['rate']) // 1000 if info['rate'] else '?'} kHz",
                                 file=str(path), duration_gap=gap, same_album=album_ok, rip_verified=checked,
                                 verdict='match' if abs(gap) <= DURATION_TOLERANCE else 'check duration'))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folders', nargs='+')
    parser.add_argument('--workspace', default='/srv/familyhub/data/quarantine/music/intake')
    args = parser.parse_args()
    json.dump(proposals(args.workspace, args.folders), sys.stdout, indent=2, ensure_ascii=False)
    print()


if __name__ == '__main__':
    main()
