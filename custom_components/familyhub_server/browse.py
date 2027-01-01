"""A person's music for Home Assistant's media browser, its search and its voice assistant."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.components.media_player import BrowseMedia, MediaClass, SearchMediaQuery

from .api import FamilyHub

CLASSES = {
    "playlist": MediaClass.PLAYLIST,
    "artist": MediaClass.ARTIST,
    "album": MediaClass.ALBUM,
    "genre": MediaClass.GENRE,
    "song": MediaClass.TRACK,
}
SHELVES = {
    "playlist": ("Playlists", "Lejátszási listák"),
    "artist": ("Artists", "Előadók"),
    "album": ("Albums", "Albumok"),
    "genre": ("Genres", "Műfajok"),
}
DAILY = ("playlist:daily", "Daily mix", "Napi mix")
# "all:artist" opens the artists. Everything else has the id FamilyHub gave it, such as "artist:north atlas".
ALL = "all:"
MOST = 2000

type Picture = Callable[[str, str, str], str]


def _thing(row: dict[str, Any], picture: Picture) -> BrowseMedia:
    return BrowseMedia(
        media_class=CLASSES.get(row["type"], MediaClass.MUSIC),
        media_content_id=row["id"],
        media_content_type=row["type"],
        title=f"{row['name']} – {row['artist']}" if row["artist"] else row["name"],
        can_play=True,
        can_expand=False,
        thumbnail=picture(row["type"], row["id"], row["cover"].rpartition("/")[2]) if row["cover"] else None,
    )


def _shelf(kind: str, language: str, children: list[BrowseMedia] | None = None) -> BrowseMedia:
    return BrowseMedia(
        media_class=MediaClass.DIRECTORY,
        media_content_id=ALL + kind,
        media_content_type=kind,
        title=SHELVES[kind][language == "hu"],
        can_play=False,
        can_expand=True,
        can_search=True,
        children=children,
        children_media_class=CLASSES[kind],
    )


async def browse(hub: FamilyHub, content_id: str | None, language: str, picture: Picture) -> BrowseMedia:
    """The first page, or everything of one kind."""
    kind = (content_id or "").removeprefix(ALL)
    if kind in SHELVES:
        return _shelf(kind, language, [_thing(row, picture) for row in await hub.find(type=kind, limit=MOST)])
    daily = dict(id=DAILY[0], type="playlist", name=DAILY[1 + (language == "hu")], artist="", cover=None)
    return BrowseMedia(
        media_class=MediaClass.DIRECTORY,
        media_content_id="",
        media_content_type="music",
        title="FamilyHub",
        can_play=False,
        can_expand=True,
        can_search=True,
        children=[_thing(daily, picture), *(_shelf(kind, language) for kind in SHELVES)],
    )


async def search(hub: FamilyHub, query: SearchMediaQuery, picture: Picture) -> list[BrowseMedia]:
    """What the words can mean, the best first. The voice assistant plays the first one."""
    classes = set(query.media_filter_classes or ())
    kinds = {kind for kind, media_class in CLASSES.items() if media_class in classes}
    if MediaClass.MUSIC in classes:
        kinds = set()
    elif classes and not kinds:
        # Films and podcasts are not in here.
        return []
    shelf = (query.media_content_id or "").removeprefix(ALL)
    if shelf in SHELVES:
        kinds = {shelf}
    rows = await hub.find(query=query.search_query, type=next(iter(kinds)) if len(kinds) == 1 else "any", limit=50)
    return [_thing(row, picture) for row in rows if not kinds or row["type"] in kinds]
