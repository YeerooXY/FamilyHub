"""Quick play routes and the shared Deezer option."""

import logging
from http.client import HTTPException

from flask import g, jsonify

from . import quick_play, quick_play_taste, similar_songs, song_facts
from .library_index import SOURCE_ID
from .playlists import PlaylistError

log = logging.getLogger(__name__)


def options(data, api_error):
    def names(key, limit, size):
        value = data.get(key, [])
        if not isinstance(value, list) or len(value) > limit or any(
                not isinstance(item, str) or not 1 <= len(item.strip()) <= size or any(ord(c) < 32 for c in item) for item in value):
            raise api_error("Invalid Quick play choice.")
        return [item.strip() for item in value]

    era = data.get("era")
    if era is not None and not (isinstance(era, list) and len(era) == 2 and all(type(y) is int and 1900 <= y <= 2100 for y in era)
                                and era[0] <= era[1]):
        raise api_error("Invalid Quick play era.")
    seed = data.get("seed", 0)
    if type(seed) is not int or not 0 <= seed < 2 ** 31:
        raise api_error("Invalid Quick play shuffle.")
    flags = {key: data.get(key, default) for key, default in (
        ("outside_artists", True), ("not_on_server", False), ("taste", False), ("new_artists", True), ("new_songs", True))}
    if any(type(value) is not bool for value in flags.values()):
        raise api_error("Invalid Quick play choice.")
    share = data.get("new_share", 30)
    references = names("reference_tracks", 30, 128)
    if type(share) is not int or not 0 <= share <= 100 or any(not SOURCE_ID.fullmatch(identifier) for identifier in references):
        raise api_error("Invalid Quick play taste choice.")
    return dict(genres=names("genres", 20, 80), languages=names("languages", 3, 8), artists=names("artists", 30, 120),
                era=tuple(era) if era else None, seed=seed, exclude=names("exclude", 1000, 128),
                reference_tracks=references, new_share=share, **flags)


def extras(library, candidates, languages, selection, taste=False):
    extra, complete = [], True
    seeds = list(dict.fromkeys(song["channel"] for song in candidates))[:2]
    artists = {song_facts.artist_key(name) for name in selection["artists"]}
    for artist in seeds:
        try:
            rows = similar_songs.suggestions(artist, "", library)
        except (OSError, HTTPException, ValueError) as error:
            if not isinstance(error, PlaylistError):
                complete = False
            log.info("quick play: Deezer had no songs to add (%s)", type(error).__name__)
            continue
        for row in rows:
            if row.get("saved") is not False:
                continue
            key = song_facts.artist_key(row.get("channel", ""))
            language = languages.get(key) or (
                "hu" if song_facts.title_language(f"{row.get('title', '')} {row.get('channel', '')}") >= 2 else "en")
            if selection["languages"] and language not in selection["languages"]:
                continue
            if not taste and artists and not selection["outside_artists"] and key not in artists:
                continue
            extra.append({**row, "_quick_play_language": language} if taste else row)
        if len(extra) >= 12:
            break
    if era := selection["era"]:
        extra = [(row, song_facts.release_year(row.get("channel", ""), row.get("title", ""))) for row in extra[:12]]
        extra = [{**row, "_quick_play_year": year} if taste else row
                 for row, year in extra if year and era[0] <= year <= era[1]]
    return extra[:8], complete


def register(app, library_tracks, listening_history, facts, body, allow, lock, api_error):
    def history_for(library):
        metadata = {t["id"]: {"channel": t.get("channel", ""), "genre": t.get("genre")} for t in library}
        return listening_history.quick_play_summary(g.user, metadata)

    @app.post("/api/quickplay")
    def quick_play_songs():
        selection = options(body(limit=96 << 10), api_error)
        with lock:
            if not allow("quickplay:" + g.user, 60, 60):
                raise api_error("Too many Quick play requests. Wait a minute.", 429)
        library = library_tracks()
        languages = song_facts.artist_languages(library)
        not_on_server = selection.pop("not_on_server")
        taste = selection.pop("taste")
        taste_options = {key: selection.pop(key) for key in ("reference_tracks", "new_share", "new_artists", "new_songs")}
        metadata = dict(year=facts.year, artist_languages=languages)
        complete, details = True, {}
        if taste:
            selection.pop("outside_artists")
            radio = (lambda songs: extras(library, songs, languages, selection, taste=True)) if not_on_server else None
            songs, style, counts, complete = quick_play_taste.pick(
                library, history_for(library), **selection, **taste_options, **metadata, extras=radio)
            total = len(songs)
            details = dict(style=style, counts=counts)
        else:
            songs, total = quick_play.pick(library, **metadata, **selection)
            if not_on_server and songs:
                extra, complete = extras(library, songs, languages, selection)
                mixed = []
                for index, song in enumerate(songs):
                    mixed.append(song)
                    if index % 4 == 3 and extra:
                        mixed.append(extra.pop(0))
                songs = mixed + extra
        return jsonify(results=songs, total=total, complete=complete,
                       years_known=sum(facts.year(t["id"]) is not None for t in library),
                       library=len(library), **details)

    @app.get("/api/quickplay/choices")
    def quick_play_choices():
        with lock:
            if not allow("quickplay-choices:" + g.user, 30, 60):
                raise api_error("Too many Quick play requests. Wait a minute.", 429)
        library = library_tracks()
        genres, artists = quick_play.rank_choices(library, history_for(library))
        related = (name for artist in artists[:3] for name in similar_songs.related_artists(artist["name"]))
        close_artists = quick_play.rank_close_artists(library, artists, related)
        return jsonify(genres=genres, artists=artists, close_artists=close_artists)
