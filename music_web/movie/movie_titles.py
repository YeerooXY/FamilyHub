"""What a release name says about the film, part or season it holds."""
import re
from . import movie_search
from .movie_aliases import ROMAN, fold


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


NUMBER_WORDS = 'one two three four five six seven eight nine ten eleven twelve'.split()
NUMBERS = {word: str(value) for words in (NUMBER_WORDS, [roman.lower() for roman in ROMAN])
           for value, word in enumerate(words, 1)}
PART_WORDS = {'part', 'episode', 'chapter', 'volume', 'vol', 'pt'}
# Folded words that number or describe a film without naming it, in English, Hungarian and other common title languages.
UNNAMING_WORDS = PART_WORDS | set(
    'movie film motion picture first second third fourth fifth resz fejezet kotet elso masodik harmadik negyedik otodik '
    'teil kapitel band erster zweiter dritter partie chapitre premiere deuxieme troisieme parte capitulo volumen primera '
    'segunda tercera capitolo prima seconda terza uno due tre um dois tres primeira terceira'.split())
FILLER_WORDS = {'the', 'a', 'an', 'and'}


def name_words(name):
    """Comparable words: "Dune: Part Three", "Dune Part III" and "Dune 3" all give dune, 3."""
    words = [NUMBERS.get(word, word) for word in fold(name).split()]
    words = [word for position, word in enumerate(words)
             if not (word in PART_WORDS and words[position + 1:position + 2] and words[position + 1].isdecimal())]
    return [word for word in words if word not in FILLER_WORDS] or words


def names_a_film(name):
    """False for a name such as "Part Three", which any film's third part could carry."""
    return any(not word.isdecimal() and word not in UNNAMING_WORDS for word in name_words(name))


def film_name_patterns(film):
    """One pattern for each name of the film that identifies it."""
    own = {fold(film.get(field) or '') for field in ('title', 'original_title')}
    year, patterns = str(film['year'] or ''), []
    for name in dict.fromkeys(row['folded'] for row in film['names']):
        if name not in own and not names_a_film(name):
            continue
        # A learned search query can carry the release year, which is checked separately.
        words = name_words(name)
        words = [word for word in words if word != year] or words
        if not words:
            continue
        # Spaces are optional: "Spider-Man" is also "Spiderman", "Schindler's" also "Schindlers".
        text = ' ?'.join(re.escape(letter) for letter in ''.join(words))
        start = '^' if all(word.isdecimal() for word in words) else r'(?<!\S)'
        patterns.append(re.compile(rf'{start}{text}(?!\S)(?: (\d+)(?!\S))?'))
    return patterns


def release_matches(film, patterns, title):
    """The release carries the film's year and one of its names, with no other part number after the name."""
    raw = fold(title).split()
    if film['imdb_id'] in raw:
        return True
    year = str(film['year'] or '')
    if year and year not in raw:
        return False
    if year:
        # What follows the year describes the recording, not the film.
        last = len(raw) - 1 - raw[::-1].index(year)
        raw = raw[:last + 1] if last else raw
    text = ' '.join(name_words(' '.join(raw)))
    return any(found[1] in (None, '1', year) for pattern in patterns for found in pattern.finditer(text))
