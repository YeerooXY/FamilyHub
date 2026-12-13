"""Lossless albums for playlist songs (owner, 11 Dec 2026).

The replace page lists album releases from the torrent search beside the YouTube recordings. Choosing one puts the
best YouTube recording in the playlist at once, so the song plays now, and marks the entry. Once that recording is
saved, a better-quality request starts for it, and the finished lossless song takes over the entry through the
normal upgrade swap, which moves playlists onto the new recording.
"""
import json

from ..library import audio_quality
from ..sources import lossless_upgrade
from ..sources.release_picker import audio_picks
from ..logs import swallowed

BADGE = {"lossless": "UHD", "lossy": "MP3 320"}


def picks(search, artist, album):
    """Up to three album releases for an entry; none when the server has no torrent search or the entry no album."""
    artist, album = (artist or "").split(",")[0].strip(), (album or "").strip()
    if search is None or not artist or not album:
        return []
    return [dict(slot=slot, badge=BADGE[slot], title=(row.get("title") or "")[:200], size=row.get("size"),
                 seeders=row.get("seeders")) for slot, row in audio_picks(search, artist, album)]


def _marked(store):
    for path in store.root.glob("*/*.json"):
        try:
            tracks = json.loads(path.read_text(encoding="utf-8")).get("tracks", [])
        except (OSError, ValueError, AttributeError) as error:
            swallowed(__name__, "_marked", error)
            continue
        for track in tracks:
            if isinstance(track, dict) and isinstance(track.get("lossless_wanted"), dict):
                yield path, track


def _clear(path, source):
    data = json.loads(path.read_text(encoding="utf-8"))
    for track in data.get("tracks", []):
        if isinstance(track, dict) and track.get("source_id") == source:
            track.pop("lossless_wanted", None)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)


def start_marked(store, lock, saved_source, start_request, log):
    """Starts a request for every marked entry whose recording is saved, then clears its mark.
    An entry whose recording is still downloading waits for the next pass."""
    finished = []
    for path, track in list(_marked(store)):
        source = track.get("source_id")
        saved = saved_source(source) if source else None
        if not saved:
            continue
        manifest = saved["manifest"]
        song = lossless_upgrade.song_record(source, manifest)
        if song is not None and not audio_quality.quality(manifest)["lossless"]:
            song["album"] = song["album"] or str(track.get("album") or "")
            song["owner"] = song["owner"] or track["lossless_wanted"].get("by")
            try:
                start_request(track["lossless_wanted"].get("by"), song)
            except Exception as error:
                log(f"playlist lossless request waits: {type(error).__name__}")
                continue
        finished.append((path, source))
    with lock:
        for path, source in finished:
            try:
                _clear(path, source)
            except (OSError, ValueError) as error:
                swallowed(__name__, "start_marked", error)
    return len(finished)
