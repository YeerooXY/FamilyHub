"""One saved edit of a playlist: the songs it keeps, their order, and the songs it gains."""
from datetime import datetime, timezone
import math
import re

SOURCE = re.compile(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})")
MAX_TRACKS, MAX_ADDED = 10_000, 500


class EditError(ValueError):
    pass


def recording(track):
    return track.get("source_id") or (track.get("match") or {}).get("id")


def _text(value):
    return isinstance(value, str) and 1 <= len(value.strip()) <= 300 and not any(ord(c) < 32 for c in value)


def _online_entry(item, user):
    title, artist, duration = item.get("title"), item.get("artist"), item.get("duration", 0)
    if (not _text(title) or not _text(artist) or type(duration) not in (int, float)
            or not math.isfinite(duration) or not 0 <= duration <= 86400):
        raise EditError("Choose valid songs.")
    match = {"id": item["id"], "url": "https://www.youtube.com/watch?v=" + item["id"], "title": title.strip(),
             "channel": artist.strip(), "duration": duration, "saved": False}
    return {"added_at": datetime.now(timezone.utc).isoformat(), "added_by": user, "album": "", "title": title.strip(),
            "artist": artist.strip(), "duration": duration, "source_id": item["id"], "spotify_uri": "",
            "match": match, "candidates": [match], "state": "ready"}


def arrange(tracks, wanted, user, saved_source, append_saved_entry):
    """`wanted` lists the result in order: an existing entry's index, or a song to add as {id, title, artist, duration}.

    Entries left out are removed. Songs already on the server are added as saved; the rest are downloaded later."""
    if not isinstance(wanted, list) or len(wanted) > MAX_TRACKS:
        raise EditError("A playlist can contain up to 10,000 entries.")
    kept = [item for item in wanted if type(item) is int]
    added = [item for item in wanted if type(item) is not int]
    if len(set(kept)) != len(kept) or any(not 0 <= index < len(tracks) for index in kept):
        raise EditError("Invalid playlist entry.")
    if len(added) > MAX_ADDED:
        raise EditError("Add up to 500 songs at a time.")
    present = {recording(tracks[index]) for index in kept}
    result = []
    for item in wanted:
        if type(item) is int:
            result.append(tracks[item])
            continue
        source = item.get("id") if isinstance(item, dict) else None
        if not isinstance(source, str) or not SOURCE.fullmatch(source):
            raise EditError("Invalid recording.")
        if source in present:
            continue
        present.add(source)
        saved = saved_source(source)
        if saved:
            append_saved_entry(result, user, source, saved)
        elif source.startswith("local-"):
            raise EditError("A chosen song is no longer in the library.")
        else:
            result.append(_online_entry(item, user))
    return result
