"""What a spoken or typed name means in a profile's music: a playlist, an artist, a song, an album or a genre.

Speech arrives without capitals, accents and punctuation, and now and then a letter off. Names are therefore compared by their words,
and the closest spelling counts only when no name holds the words that were asked for.
"""
from collections import Counter, defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
import re
import unicodedata

from ..library.catalog_search import clean_title
from ..library.genres import genre_key, genre_label, most_common_genre
from .album_catalogue import PLACEHOLDERS, main_artist
from .home_albums import CREDIT_SEPARATORS

# With names that fit equally well, "Queen" is the artist and "Thriller" the song. A playlist of one's own comes first: its owner named it.
KINDS = ('own', 'artist', 'playlist', 'genre', 'song', 'album')
ASKED = {'any': None, 'music': None, 'track': 'song', **{kind: kind for kind in KINDS[1:]}}
SMALL = {'the', 'a', 'an', 'and', 'az', 'es', 'feat', 'ft', 'featuring'}
ANYTHING = {'', 'music', 'some music', 'something', 'anything', 'zene', 'zenet', 'valami', 'valamit', 'valami zene', 'valami zenet'}
# The mix of the day that Home offers.
DAILY = re.compile(r'(?:the |my |az? )?(?:daily|napi) (?:mix(?:et|em|emet)?|valogatas(?:t|om|omat)?)')
# "the album Discovery", "Discovery album", and the same in Hungarian.
SAID = {
    'playlist': r'(?:my )?playlist(?: called)?|lejatszasi list(?:a|at|am|amat)',
    'album': r'album(?:ot)?|lemez(?:t)?',
    'song': r'song|track|dal(?:t)?|szam(?:ot)?',
    'artist': r'artist|band|songs by|music by|eloado(?:t)?|zenekar(?:t)?|egyuttes(?:t)?',
}
CLOSE = .79
BRACKETS = re.compile(r'\s*[\[(][^\])]*[\])]')
EDITION = re.compile(r'\s+-\s+(?:\d{4}\s+)?(?:remaster|live|radio edit|single|mono|stereo|deluxe|anniversary).*$', re.I)


@dataclass
class Found:
    kind: str
    key: str
    name: str
    artist: str
    tracks: list
    fit: int = 0

    @property
    def id(self):
        """Names this result for a later request (`opened`)."""
        return f'{self.kind}:{self.key}'

    @property
    def ordered(self):
        """An album and a playlist have an order of their own; the songs of an artist or a genre are a mix."""
        return self.kind in ('album', 'playlist')


def plain(text):
    text = re.sub("['\u2019\u02bc`\u00b4]", '', unicodedata.normalize('NFKD', text or '').lower())
    return ' '.join(re.findall(r'[^\W_]+', ''.join(c for c in text if not unicodedata.combining(c))))


def words(text):
    text = plain(text)
    return ' '.join(word for word in text.split() if word not in SMALL) or text


def fit(name, wanted, artist=''):
    """0: this is the name. 1: it begins with it. 2: it holds every word. 3: it holds words that begin that way. None: something else.
    The artist may be named along with a song or an album."""
    if name == wanted or artist and wanted in (f'{name} {artist}', f'{artist} {name}'): return 0
    if name.startswith(wanted + ' '): return 1
    asked, own = wanted.split(), name.split()
    have = own + artist.split()
    if not any(word.startswith(part) for part in asked for word in own): return None
    if all(part in have for part in asked): return 2
    return 3 if all(any(word.startswith(part) for word in have) for part in asked) else None


def credits(track):
    """Everybody a song is credited to, the whole credit first: "Simon & Garfunkel" is one act and two people."""
    names = [track.get('channel') or '', *CREDIT_SEPARATORS.split(track.get('channel') or ''), main_artist(track)]
    return list(dict.fromkeys(name.strip() for name in names if name.strip()))


def short_title(track):
    """The title as people say it, without "(Official Video)" and "- Remastered 2011"."""
    title = clean_title(track.get('channel') or '', track.get('title') or '')
    return EDITION.sub('', BRACKETS.sub('', title)).strip() or title


class Library:
    """The songs of the server, arranged by the names people use."""

    def __init__(self, tracks):
        self.songs = [(words(short_title(track)), words(track.get('title') or ''), words(track.get('channel') or ''), track) for track in tracks]
        artists, albums, genres = defaultdict(lambda: ([], Counter())), defaultdict(list), defaultdict(lambda: ([], Counter()))
        for track in tracks:
            seen = set()
            for name in credits(track):
                if (key := words(name)) in seen or not key: continue
                seen.add(key)
                artists[key][0].append(track)
                artists[key][1][name] += 1
            album = (track.get('library_album') or '').strip()
            if album.lower() not in PLACEHOLDERS and words(album): albums[words(album)].append(track)
            if (label := genre_label(track.get('genre'))) != 'Unsorted':
                genres[genre_key(label)][0].append(track)
                genres[genre_key(label)][1][label] += 1
        self.artists = {key: (names.most_common(1)[0][0], songs) for key, (songs, names) in artists.items()}
        self.genres = {words(name): (name, songs) for songs, names in genres.values() if (name := most_common_genre(names))}
        self.albums = [album for key, songs in albums.items() for album in self._albums(key, songs)]

    def opened(self, identifier, playlists):
        """What an id from an earlier search stands for now, or None when it is gone."""
        kind, _, key = identifier.partition(':')
        if kind == 'song':
            return next((Found(kind, key, track.get('title') or '', track.get('channel') or '', [track]) for *_, track in self.songs if track['id'] == key), None)
        if kind == 'playlist': return next((Found(kind, key, name, '', tracks) for pid, name, _, tracks in playlists if pid == key and tracks), None)
        if kind == 'album': return next((Found(kind, key, name, by, tracks) for whole, name, by, tracks in self.albums if album_key(whole, by) == key), None)
        named = {'artist': self.artists, 'genre': self.genres}.get(kind, {}).get(key)
        return Found(kind, key, named[0], '', named[1]) if named else None

    @staticmethod
    def _albums(key, songs):
        """(key, name, artist, songs) of the albums with this name. Two artists can both have a "Greatest Hits"; a compilation has many."""
        name = Counter(song['library_album'].strip() for song in songs).most_common(1)[0][0]
        artists = defaultdict(list)
        for song in songs: artists[words(main_artist(song))].append(song)
        if max(map(len, artists.values())) * 2 < len(songs): return [(key, name, '', songs)]
        return [(key, name, main_artist(own[0]), own) for own in artists.values()]


def album_key(key, artist):
    return f'{key}|{words(artist)}'


def split_request(query):
    """The words of a request without "the album" and such, and the kind these stood for."""
    query = plain(query)
    for kind, said in SAID.items():
        for pattern in (rf'(?:the |my |az? )?(?:{said}) (.+)', rf'(?:the |my |az? )?(.+) (?:{said})'):
            if match := re.fullmatch(pattern, query): return match[1], kind
    return query, None


def shelf(library, playlists, kind):
    """Everything of one kind, by name."""
    if kind == 'playlist': rows = [Found(kind, pid, name, '', tracks) for pid, name, _, tracks in playlists if tracks]
    elif kind == 'album': rows = [Found(kind, album_key(key, by), name, by, tracks) for key, name, by, tracks in library.albums]
    else: rows = [Found(kind, key, name, '', tracks) for key, (name, tracks) in {'artist': library.artists, 'genre': library.genres}.get(kind, {}).items()]
    return sorted(rows, key=lambda found: (plain(found.name), plain(found.artist)))


def search(library, playlists, query, kind=None, artist='', plays=None, limit=20):
    """What a request can mean, the best first. `playlists` holds (id, name, own, tracks), and `plays` how often each song was played."""
    said, meant = split_request(query)
    readings = [(said, kind or meant, artist), (query, kind, artist)]
    title, by, singer = said.rpartition(' by ')
    if by and not artist: readings.append((title, kind or meant, singer))
    # "Song 2" and "Stand by Me" are names themselves, so the reading that fits best counts.
    found = [rows for reading in readings if (rows := _search(library, playlists, *reading, plays or {}))]
    if found: return min(found, key=lambda rows: rows[0].fit)[:limit]
    closest = _closest(library, playlists, said, kind or meant, artist)
    return [closest] if closest else []


def _search(library, playlists, query, kind, artist, plays):
    wanted, singer = words(query), words(artist)
    if not wanted:
        # Only an artist: "songs by ABBA".
        if not singer or kind not in (None, 'artist'): return []
        wanted, singer, kind = singer, '', 'artist'
    found = []

    def add(fits, order, *rest):
        if fits is not None: found.append((fits, KINDS.index(order), Found(*rest, fits)))

    def suits(name): return not singer or name and fit(name, singer) in (0, 1, 2)

    if kind in (None, 'playlist') and not singer:
        for pid, name, own, tracks in playlists:
            if tracks: add(fit(words(name), wanted), 'own' if own else 'playlist', 'playlist', pid, name, '', tracks)
    if kind in (None, 'artist') and not singer:
        for key, (name, tracks) in library.artists.items(): add(fit(key, wanted), 'artist', 'artist', key, name, '', tracks)
    if kind in (None, 'genre') and not singer:
        for key, (name, tracks) in library.genres.items(): add(fit(key, wanted), 'genre', 'genre', key, name, '', tracks)
    if kind in (None, 'album'):
        for key, name, by, tracks in library.albums:
            if suits(words(by)): add(fit(key, wanted, words(by)), 'album', 'album', album_key(key, by), name, by, tracks)
    if kind in (None, 'song'):
        for short, whole, by, track in library.songs:
            if not suits(by): continue
            fits = min((value for value in (fit(short, wanted, by), fit(whole, wanted, by)) if value is not None), default=None)
            add(fits, 'song', 'song', track['id'], track.get('title') or '', track.get('channel') or '', [track])
    # Then what this person plays most, and the name that says little more than what was asked for.
    found.sort(key=lambda row: (row[0], row[1], -sum(plays.get(track['id'], 0) for track in row[2].tracks), len(row[2].name), -len(row[2].tracks)))
    return [row[2] for row in found]


def _closest(library, playlists, query, kind, artist):
    """The one name that sounds most like the request: "bohemian rapsody", or the Hungarian "Queent"."""
    wanted = words(f'{query} {artist}').replace(' ', '')
    if len(wanted) < 3: return None
    best, found = CLOSE, None
    matcher = SequenceMatcher(autojunk=False)
    matcher.set_seq2(wanted)

    def compare(names, make):
        nonlocal best, found
        for name in names:
            matcher.set_seq1(name.replace(' ', ''))
            if matcher.real_quick_ratio() > best and matcher.quick_ratio() > best and (ratio := matcher.ratio()) > best: best, found = ratio, make

    # In the order of KINDS: the first of two equally close names stays.
    def lists(mine):
        for pid, name, own, tracks in playlists:
            if own == mine and tracks: compare([words(name)], lambda row=(pid, name, '', tracks): Found('playlist', *row, 4))

    if kind in (None, 'playlist'): lists(True)
    if kind in (None, 'artist'):
        for key, (name, tracks) in library.artists.items(): compare([key], lambda row=(key, name, '', tracks): Found('artist', *row, 4))
    if kind in (None, 'playlist'): lists(False)
    if kind in (None, 'genre'):
        for key, (name, tracks) in library.genres.items(): compare([key], lambda row=(key, name, '', tracks): Found('genre', *row, 4))
    if kind in (None, 'song'):
        for short, _, by, track in library.songs:
            compare([short, f'{short} {by}', f'{by} {short}'],
                    lambda track=track: Found('song', track['id'], track.get('title') or '', track.get('channel') or '', [track], 4))
    if kind in (None, 'album'):
        for key, name, by, tracks in library.albums:
            compare([key, f'{key} {words(by)}', f'{words(by)} {key}'], lambda row=(album_key(key, by), name, by, tracks): Found('album', *row, 4))
    return found and found()
