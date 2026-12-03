"""Season and episode naming: what a release or a query says about the season it holds."""
import re
from . import movie_search


SEASON_QUERY = re.compile(r'(.+?)\s+(?:season\s+|s)(\d{1,3})$', re.I)


SEASON_MARKER = re.compile(r'\b(?:season[\s._-]+|s)(\d{1,3})(?!\d)', re.I)


def season_pack(title, wanted_words, season):
    if not wanted_words <= movie_search.words(title):
        return False
    markers = list(SEASON_MARKER.finditer(title))
    # "Season 2 S02" names the same season twice; two different seasons are a multi-season pack.
    if not markers or {int(marker[1]) for marker in markers} != {season}:
        return False
    suffix = title[markers[-1].end():]
    return not re.match(r'(?:[\s._-]*(?:e(?:p(?:isode)?)?[\s._-]*\d|x\d)|\s*(?:[-–/&+,]|and\b|to\b)\s*\d)', suffix, re.I)
