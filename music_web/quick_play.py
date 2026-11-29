"""Quick play: a queue from the library that strictly follows the chosen genres, languages, era and artists.

Genres are strict: only songs whose genre is one of the chosen ones. Language comes from song_facts' guess per
artist. With an era chosen, songs of unknown release year are left out, so a 90s session has no newer songs.
Preferred artists either limit the queue to them, or, with outside artists allowed, are picked twice as often.
The order is shuffled so that no artist plays twice in a row and none takes more than three of the first forty.
"""
import random
from collections import Counter, defaultdict

from .genres import genre_key, genre_label, most_common_genre
from .song_facts import artist_key

LANGUAGES = ("en", "hu", "other")
MAX_SONGS = 200
PER_ARTIST_EARLY = 3
EARLY = 40


def rank_choices(library, history):
    genre_votes = defaultdict(Counter)
    artist_songs, artist_names, artist_plays = Counter(), {}, Counter()
    for track in library:
        genre = genre_label(track.get("genre"))
        genre_votes[genre_key(genre)][genre] += 1
        name = track.get("channel", "")
        if key := artist_key(name):
            artist_songs[key] += 1
            artist_names.setdefault(key, name)

    genre_plays = {genre_key(name): row["plays"] for name, row in history["genres"].items()}
    for name, row in history["artists"].items():
        artist_plays[artist_key(name)] += row["plays"]

    genres = [dict(name=most_common_genre(votes), plays=genre_plays.get(key, 0), songs=sum(votes.values()))
              for key, votes in genre_votes.items()]
    artists = [dict(name=artist_names[key], plays=plays, songs=artist_songs[key], close=False)
               for key, plays in artist_plays.items() if plays > 0 and artist_songs[key]]
    genres.sort(key=lambda row: (-row["plays"], -row["songs"], row["name"]))
    artists.sort(key=lambda row: (-row["plays"], -row["songs"], row["name"]))
    return genres[:40], artists[:12]


def rank_close_artists(library, artists, related_names):
    seen = {artist_key(row["name"]) for row in artists}
    candidates = {}
    for name in related_names:
        if (key := artist_key(name)) and key not in seen:
            candidates.setdefault(key, name)
    if not candidates:
        return []
    songs = Counter(artist_key(track.get("channel", "")) for track in library)
    keys = sorted(candidates, key=lambda key: (songs[key], candidates[key]))
    return [dict(name=candidates[key], songs_on_server=songs[key], close=True) for key in keys[:8]]


def matches(track, *, genres, languages, era, artists, outside_artists, year, language):
    if genres and genre_key(track.get("genre") or "") not in genres:
        return False
    if languages and language not in languages:
        return False
    if era:
        if year is None or not era[0] <= year <= era[1]:
            return False
    if artists and not outside_artists and artist_key(track.get("channel", "")) not in artists:
        return False
    return True


def order(tracks, artists=(), seed=None):
    """Spreads artists out: each step takes a random artist other than the previous one, weighted by how many
    songs it has left (preferred artists count double), so large artists are spaced through the whole queue."""
    rng = random.Random(seed)
    groups = {}
    for track in tracks:
        groups.setdefault(artist_key(track.get("channel", "")), []).append(track)
    for songs in groups.values():
        rng.shuffle(songs)
    result, early, previous = [], {}, None
    while groups:
        def allowed(artist, strict):
            return artist != previous and not (strict and len(result) < EARLY and early.get(artist, 0) >= PER_ARTIST_EARLY)
        choices = [a for a in groups if allowed(a, True)] or [a for a in groups if allowed(a, False)] or list(groups)
        weights = [len(groups[a]) * (2 if a in artists else 1) for a in choices]
        artist = rng.choices(choices, weights)[0]
        result.append(groups[artist].pop())
        if len(result) <= EARLY:
            early[artist] = early.get(artist, 0) + 1
        if not groups[artist]:
            del groups[artist]
        previous = artist
    return result


def pick(tracks, *, genres=(), languages=(), era=None, artists=(), outside_artists=True,
         year=lambda song_id: None, artist_languages=None, exclude=(), seed=None, limit=MAX_SONGS):
    genres = {genre_key(g) for g in genres if genre_key(g) not in ("", "unsorted")}
    languages = {language for language in languages if language in LANGUAGES}
    artists = {artist_key(a) for a in artists if artist_key(a)}
    if languages == set(LANGUAGES):
        languages = set()
    artist_languages = artist_languages or {}
    exclude = set(exclude)
    chosen, seen = [], set()
    for track in tracks:
        song_id = track.get("id")
        if not song_id or song_id in exclude or song_id in seen:
            continue
        language = artist_languages.get(artist_key(track.get("channel", "")), "en")
        if matches(track, genres=genres, languages=languages, era=era, artists=artists,
                   outside_artists=outside_artists, year=year(song_id), language=language):
            chosen.append(track)
            seen.add(song_id)
    return order(chosen, artists, seed)[:limit], len(chosen)
