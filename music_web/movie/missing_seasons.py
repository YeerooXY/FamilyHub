"""Which releases fetch every missing season of a series with the fewest downloads (11 Dec 2026)."""
import re
from datetime import date

from . import movie_search
from ..sources import release_picker

EPISODE = re.compile(r'\bS\d{1,3}[\s._-]*E\d{1,4}\b|\b\d{1,2}x\d{2,3}\b', re.I)
RANGE = re.compile(r'\bS(\d{1,3})[\s._]*[-–][\s._]*S?(\d{1,3})(?!\d)|'
                   r'\b(?:seasons?|series)[\s._-]*(\d{1,3})[\s._-]*(?:-|–|to)[\s._-]*(\d{1,3})(?!\d)', re.I)
MARKER = re.compile(r'\b(?:season[\s._-]*|s)(\d{1,3})(?!\d)', re.I)
COMPLETE = re.compile(r'\b(?:complete|full)[\s._-]+(?:series|show|collection)\b|\bteljes[\s._-]+sorozat\b', re.I)
LIMIT = 999


def aired(detail, today=None):
    """Season numbers that have aired episodes, from a TMDB `tv/<id>` reply. Specials (season 0) are left out."""
    today = (today or date.today()).isoformat()
    rows = detail.get('seasons') if isinstance(detail, dict) else None
    return sorted({row['season_number'] for row in rows or () if isinstance(row, dict)
                   and type(row.get('season_number')) is int and 0 < row['season_number'] <= LIMIT
                   and type(row.get('episode_count')) is int and row['episode_count'] > 0
                   and isinstance(row.get('air_date'), str) and row['air_date'][:10] <= today})


def span(title, seasons):
    """The seasons a release holds, or None for single episodes and titles that name no season."""
    if EPISODE.search(title):
        return None
    found = set()
    for match in RANGE.finditer(title):
        first, last = (int(value) for value in (match[1] or match[3], match[2] or match[4]))
        if first <= last <= LIMIT:
            found.update(range(first, last + 1))
    if not found:
        found = {int(match[1]) for match in MARKER.finditer(title) if 0 < int(match[1]) <= LIMIT}
    if not found and COMPLETE.search(title):
        found = set(seasons)
    return frozenset(found) or None


def names_match(title, names):
    words = movie_search.words(title)
    return any(name and name <= words for name in names)


def plan(rows, missing, seasons):
    """Picks releases until every missing season is covered. A well-shared release always beats a poorly shared
    one; then the release that brings the most missing seasons wins, then picture quality, then sharing."""
    left, picks, candidates = set(missing), [], []
    for row in rows:
        holds = span(row.get('title') or '', seasons)
        seeders = row.get('seeders') if type(row.get('seeders')) is int else 0
        if holds and holds & left and seeders > 0:
            candidates.append((row, holds, seeders, release_picker.score(release_picker.video_row(row))))
    while left:
        useful = [entry for entry in candidates if entry[1] & left]
        if not useful:
            break
        row, holds, seeders, score = max(useful, key=lambda entry: (
            entry[2] >= 3, len(entry[1] & left), entry[3], entry[2]))
        picks.append(dict(row, seasons=sorted(holds & set(seasons) or holds)))
        left -= holds
        candidates = [entry for entry in candidates if entry[0] is not row]
    return picks, sorted(left)
