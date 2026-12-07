"""Chooses the best few releases for one catalogue identity, the same way for films and songs.

Video: best picture that arrives soon, a 1080p middle ground by size per hour, and the smallest decent copy.
Audio: lossless first, then 320 kbps or V0, scored by what the release wraps around the wanted names.
The server ranks, so the apps only draw the answer (3 Dec 2026). The video rules come from the app's former movie-picks.js.
"""
import math
import re

from . import lossless_finder

GB = 1e9
ASSUMED_MBPS = 100
FAST_ENOUGH_SECONDS = 2 * 24 * 3600
MIN_BEST_SEEDERS = 10
MIDDLE_GB_PER_HOUR = (6, 20)
BUDGET_MAX_GB_PER_HOUR = 6

CAMERA_COPY = re.compile(r'\b(?:(?:HD)?CAM(?:[ ._-]?RIP)?|(?:HD)?TS|TELESYNC|TELECINE|HDTC|SCR(?:EENER)?|DVDSCR|PRE[ ._-]?DVD)\b', re.I)
UPSCALED = re.compile(
    r'\b(?:upscal(?:e|ed|ing)|(?:remaster|enhanc)(?:ed)?[ ._-]?(?:by[ ._-]?)?AI|AI[ ._-]?(?:upscal\w*|enhanc\w*|remaster\w*|restor\w*)'
    r'|RIFE|Topaz|DLSS|fan[ ._-]?edit|(?:48|60)[ ._-]?fps)\b', re.I)
FAN_OR_SAMPLE = re.compile(r'\b(?:fan[ ._-]?edit|sample|trailer)\b', re.I)


def resolution(title):
    found = re.search(r'\b(4320|2160|1440|1080|720|576|540|480)[pi]\b', title, re.I)
    if found:
        return int(found[1])
    if re.search(r'\b8K\b', title, re.I):
        return 4320
    if re.search(r'\b(?:4K|UHD)\b', title, re.I):
        return 2160
    if re.search(r'\bFHD\b', title, re.I):
        return 1080
    return 720 if re.search(r'(?<!DTS[ ._-])\bHD\b', title, re.I) else 0


def is_upscaled(title):
    return bool(UPSCALED.search(title) or re.search(r'\bAI\b', title.replace('A.I.', '')))


def video_row(row, minutes=None):
    """Adds what ranking needs to a release: picture height, the length of the film and an estimated download time."""
    title = row.get('title') or ''
    size = row.get('size') if isinstance(row.get('size'), (int, float)) and row['size'] > 0 else 0
    return dict(row, height=resolution(title), size=size, minutes=minutes or 0,
                seeders=row['seeders'] if isinstance(row.get('seeders'), int) else 0,
                seconds=size * 8 / (ASSUMED_MBPS * 1e6), upscaled=is_upscaled(title))


def eligible(row):
    """Whether a release may be recommended at all; everything else stays under 'Show all releases'."""
    if row['upscaled'] or not 720 <= row['height'] < 4320:
        return False
    if CAMERA_COPY.search(row['title']) or FAN_OR_SAMPLE.search(row['title']):
        return False
    return row['seeders'] >= 3 and row['size'] > 0


def score(row):
    """Higher is better: picture first, then source, HDR, sound and codec; crushed encodes lose points."""
    title = row['title']
    points = 40 if row['height'] >= 2160 else 25 if row['height'] >= 1080 else 10
    if re.search(r'\bremux\b', title, re.I):
        points += 30
    elif re.search(r'\b(?:blu[ ._-]?ray|bdrip|brrip)\b', title, re.I):
        points += 22
    elif re.search(r'\bweb[ ._-]?dl\b', title, re.I):
        points += 15
    elif re.search(r'\bweb[ ._-]?rip\b', title, re.I):
        points += 10
    elif re.search(r'\b[hp]dtv\b', title, re.I):
        points += 4
    else:
        points += 8
    if re.search(r'\b(?:DV|DOVI|Dolby[ ._-]?Vision)\b', title, re.I):
        points += 8
    elif re.search(r'\b(?:HDR(?:10)?(?:\+)?|HLG)\b', title, re.I):
        points += 6
    if re.search(r'\batmos\b', title, re.I) or re.search(r'\bdts[ ._:-]*x\b', title, re.I):
        points += 7
    elif re.search(r'\b(?:truehd|dts[ ._-]*hd)', title, re.I):
        points += 6
    elif re.search(r'\b(?:ddp|dd\+|e[ ._-]?ac3)', title, re.I):
        points += 3
    elif re.search(r'\bdts\b', title, re.I):
        points += 2
    if re.search(r'\b(?:x265|h[ ._]?265|hevc|av1)\b', title, re.I):
        points += 3
    if row['minutes'] > 0:
        mbps = row['size'] * 8 / (row['minutes'] * 60 * 1e6)
        needed = 10 if row['height'] >= 2160 else 4 if row['height'] >= 1080 else 2
        if mbps < needed:
            points -= round((1 - mbps / needed) * 20)
    return points


def _per_hour(row):
    return row['size'] / GB / (row['minutes'] / 60) if row['minutes'] > 0 else None


def _by_score(row):
    return (-score(row), row['size'])


def pick_video(rows, minutes=None):
    """Up to three picks as (slot, row): 'best', 'middle', 'budget'. A release is never picked twice."""
    candidates = [row for row in (video_row(row, minutes) for row in rows) if eligible(row)]
    if not candidates:
        return []
    picks, used = [], set()

    def take(slot, options):
        row = next((item for item in options if id(item) not in used), None)
        if row is not None:
            used.add(id(row))
            picks.append((slot, row))

    take('best', sorted((row for row in candidates if row['seeders'] >= MIN_BEST_SEEDERS and row['seconds'] <= FAST_ENOUGH_SECONDS), key=_by_score))
    known = all(_per_hour(row) is not None for row in candidates)
    if known:
        middle = [row for row in candidates if MIDDLE_GB_PER_HOUR[0] <= _per_hour(row) <= MIDDLE_GB_PER_HOUR[1]]
    else:
        sizes = sorted(row['size'] for row in candidates)
        low, high = sizes[math.floor(len(sizes) * .25)], sizes[math.ceil(len(sizes) * .75) - 1]
        middle = [row for row in candidates if low <= row['size'] <= high]
    # The middle ground is a 1080p copy: in the usual size range when one exists, otherwise any 1080p release.
    # It is always a smaller file than the best quality pick; a bigger one is no middle ground.
    best_size = picks[0][1]['size'] if picks else math.inf
    middle = [row for row in middle if row['size'] < best_size]
    full_hd = [row for row in candidates if 1080 <= row['height'] < 2160 and row['size'] < best_size]
    middle_1080 = [row for row in middle if 1080 <= row['height'] < 2160]
    take('middle', sorted(middle_1080 or full_hd or middle, key=_by_score))
    floor = [row for row in candidates if _per_hour(row) <= BUDGET_MAX_GB_PER_HOUR and row['seconds'] <= FAST_ENOUGH_SECONDS] if known else candidates
    decent = [row for row in floor if not row['minutes'] > 0 or
              row['size'] * 8 / (row['minutes'] * 60 * 1e6) >= (2.5 if row['height'] >= 1080 else 1.2)]
    take('budget', sorted(decent, key=lambda row: (row['size'], -score(row))))
    return picks


def audio_picks(search, artist, album):
    """The picks for an album from `search(query)`: FLAC releases first, and only when there are none, 320 kbps or V0.
    Both the finder and the prewarm route search through the same cached `search`, so a prewarm saves the real search."""
    picks = pick_audio(search(f'{artist} {album} FLAC'), artist, album)
    return picks or pick_audio(search(f'{artist} {album} 320'), artist, album)


def pick_audio(rows, artist, album, count=3):
    """The best albums as FLAC first; when nobody shares FLAC, 320 kbps or V0. Returns (slot, row) pairs."""
    picks = []
    for slot, lossy in (('lossless', False), ('lossy', True)):
        scored = sorted(((lossless_finder.rank(row, artist, album, lossy), index) for index, row in enumerate(rows)
                         if lossless_finder.rank(row, artist, album, lossy) is not None), key=lambda pair: -pair[0])
        picks.extend((slot, rows[index]) for _, index in scored[:count])
        if picks:
            break
    return picks[:count]
