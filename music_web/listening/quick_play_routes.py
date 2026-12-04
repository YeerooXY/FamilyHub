"""Quick play routes and the shared Deezer option."""

import logging
from http.client import HTTPException

from flask import g, jsonify, request

from . import quick_play
from . import quick_play_taste
from . import similar_songs
from ..library import song_facts
from .quick_play_discovery import Discovery, new_recordings
from ..library.library_index import SOURCE_ID
from ..playlist.playlists import PlaylistError

log = logging.getLogger(__name__)


MAX_BATCHES = 4


def names_of(value, api_error):
    if not isinstance(value, list) or len(value) > 30 or any(
            not isinstance(item, str) or not 1 <= len(item.strip()) <= 120 or any(ord(c) < 32 for c in item) for item in value):
        raise api_error("Invalid Quick play choice.")
    return [item.strip() for item in value]


def pick_batches(library, history, batches, selection, taste_options, metadata, limit):
    """One queue from several batches of artists: each batch is picked with its own new-song share, then the batches
    are spread through the queue so no batch or artist plays in a long run."""
    total = limit or quick_play.MAX_SONGS
    taken = set(selection["exclude"])
    chosen, styles, counts = [], [], dict(new=0, known=0)
    artists = []
    for index, batch in enumerate(batches):
        room = total // len(batches) + (index < total % len(batches))
        options = {**selection, **taste_options, "artists": batch["artists"], "new_share": batch["new_share"],
                   "exclude": list(taken), "seed": selection["seed"] + index, "limit": max(1, room)}
        songs, style, count, _ = quick_play_taste.pick(library, history, **options, **metadata)
        for song in songs:
            song["batch"] = index
            taken.add(song["id"])
        chosen.extend(songs)
        artists.extend(batch["artists"])
        styles.extend(row for row in style if all(row["genre"] != seen["genre"] for seen in styles))
        counts["new"] += count["new"]
        counts["known"] += count["known"]
    preferred = {song_facts.artist_key(name) for name in artists}
    return quick_play.order(chosen, preferred, selection["seed"])[:total], styles, counts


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
        ("outside_artists", True), ("not_on_server", False), ("taste", False), ("new_artists", True), ("new_songs", True),
        ("only_picked", False))}
    if any(type(value) is not bool for value in flags.values()):
        raise api_error("Invalid Quick play choice.")
    share = data.get("new_share", 30)
    limit = data.get("limit")
    references = names("reference_tracks", 30, 128)
    if type(share) is not int or not 0 <= share <= 100 or any(not SOURCE_ID.fullmatch(identifier) for identifier in references):
        raise api_error("Invalid Quick play taste choice.")
    if limit is not None and (type(limit) is not int or not 1 <= limit <= quick_play.PREVIEW_LIMIT or not flags["taste"]):
        raise api_error("Invalid Quick play song limit.")
    raw_batches = data.get("batches", [])
    if not isinstance(raw_batches, list) or len(raw_batches) > MAX_BATCHES or any(
            not isinstance(batch, dict) or set(batch) - {"artists", "new_share"} or type(batch.get("new_share", 30)) is not int
            or not 0 <= batch.get("new_share", 30) <= 100 for batch in raw_batches):
        raise api_error("Invalid Quick play batches.")
    batches = [dict(artists=names_of(batch.get("artists", []), api_error), new_share=batch.get("new_share", 30))
               for batch in raw_batches]
    return dict(batches=batches, genres=names("genres", 20, 80), languages=names("languages", 3, 8), artists=names("artists", 30, 120),
                era=tuple(era) if era else None, seed=seed, exclude=names("exclude", 1000, 128),
                reference_tracks=references, new_share=share, limit=limit, **flags)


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
    discovery = Discovery()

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
        limit = selection.pop("limit")
        if limit is None and set(selection["languages"]).issubset(quick_play.LANGUAGES):
            languages = song_facts.artist_languages(library)
        else:
            languages = quick_play.library_languages(library)
        not_on_server = selection.pop("not_on_server")
        taste = selection.pop("taste")
        batches = selection.pop("batches")
        taste_options = {key: selection.pop(key) for key in ("reference_tracks", "new_share", "new_artists", "new_songs", "only_picked")}
        metadata = dict(year=facts.year, artist_languages=languages)
        complete, details = True, {}
        if taste:
            selection.pop("outside_artists")
            history = history_for(library)
            if batches:
                songs, style, counts = pick_batches(library, history, batches, selection,
                                                    {key: value for key, value in taste_options.items() if key != "new_share"},
                                                    metadata, limit)
                details["pending"] = False
            elif limit is None:
                radio = (lambda songs: extras(library, songs, languages, selection, taste=True)) if not_on_server else None
                songs, style, counts, complete = quick_play_taste.pick(
                    library, history, **selection, **taste_options, **metadata, extras=radio)
            else:
                args = dict(**selection, **taste_options, **metadata, limit=limit)
                songs, style, counts, _ = quick_play_taste.pick(library, history, **args)
                pending = False
                wanted_new = (limit * taste_options["new_share"] + 50) // 100
                if (not_on_server and taste_options["new_songs"] and wanted_new
                        and (len(songs) < limit or counts["new"] < wanted_new)):
                    seeds = selection["artists"] or [song["channel"] for song in songs]
                    year = facts.year if selection["era"] else lambda _: None

                    def pick_cached(rows):
                        return quick_play_taste.pick(library, history, **args,
                            extras=lambda _: (new_recordings(rows, library, languages, year), True))

                    rows, _, complete = discovery.cached(seeds, extend=False)
                    if rows:
                        songs, style, counts, _ = pick_cached(rows)
                    if not selection["era"] and (len(songs) < limit or counts["new"] < wanted_new):
                        latest, pending, complete = discovery.cached(seeds, extend=True)
                        if latest != rows:
                            songs, style, counts, _ = pick_cached(latest)
                details["pending"] = pending
            total = len(songs)
            details.update(style=style, counts=counts)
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
        choices = dict(genres=genres, artists=artists, close_artists=close_artists)
        if request.args.get("include") == "languages":
            languages = quick_play.library_languages(library)
            choices["languages"] = sorted({quick_play.recording_language(track, languages) for track in library})
        return jsonify(choices)
