"""One media player for each device on which a person has FamilyHub open."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from typing import Any

from homeassistant.components.media_player import (
    ATTR_MEDIA_ENQUEUE,
    BrowseError,
    BrowseMedia,
    MediaPlayerDeviceClass,
    MediaPlayerEnqueue,
    MediaPlayerEntity,
    MediaPlayerEntityFeature as Feature,
    MediaPlayerState,
    MediaType,
    RepeatMode,
    SearchError,
    SearchMedia,
    SearchMediaQuery,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .api import RECORDING, CannotConnect, FamilyHubError
from .browse import CLASSES, browse, search
from .const import DOMAIN
from .coordinator import Device, FamilyHubConfigEntry, FamilyHubCoordinator

PARALLEL_UPDATES = 0
ALWAYS = (
    Feature.PLAY | Feature.PAUSE | Feature.NEXT_TRACK | Feature.PREVIOUS_TRACK | Feature.SEEK
    | Feature.PLAY_MEDIA | Feature.BROWSE_MEDIA | Feature.SEARCH_MEDIA
)
# What a device names among the changes it takes from others. A phone keeps its volume to itself.
ACCEPTS = {
    "volume": Feature.VOLUME_SET | Feature.VOLUME_MUTE,
    "shuffle": Feature.SHUFFLE_SET,
    "repeat": Feature.REPEAT_SET,
    "stop": Feature.STOP,
}
MODELS = {"windows": "Windows PC", "mac": "Mac", "android": "Android", "iphone": "iPhone", "ipad": "iPad"}
ASKED = {"track": "song", **{kind: kind for kind in CLASSES}}
# After a restart nobody knows how loud a muted device was.
UNMUTED = 0.3
# The place in a song is told again only when it is off by more than this many seconds.
DRIFT = 2
# A device that has checked in this long after a press has carried it out.
DONE = timedelta(seconds=0.5)


@contextmanager
def _told(kind: type[HomeAssistantError] = HomeAssistantError) -> Iterator[None]:
    """Puts a refusal into words on Home Assistant's screen."""
    try:
        yield
    except CannotConnect as error:
        raise kind(translation_domain=DOMAIN, translation_key="no_answer") from error
    except FamilyHubError as error:
        raise kind(str(error)) from error


def identity(entry: FamilyHubConfigEntry, key: Device) -> str:
    """Names a device for as long as it keeps its name."""
    return f"{entry.unique_id}:{key[0]}:{key[1]}"


async def async_setup_entry(
    hass: HomeAssistant, entry: FamilyHubConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback
) -> None:
    """Adds a player for every device when it is seen for the first time."""
    coordinator = entry.runtime_data
    known: set[Device] = set()

    @callback
    def add_new() -> None:
        new = coordinator.data.keys() - known
        known.update(new)
        async_add_entities(FamilyHubPlayer(coordinator, key) for key in new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


class FamilyHubPlayer(CoordinatorEntity[FamilyHubCoordinator], MediaPlayerEntity):
    """FamilyHub on one device."""

    _attr_has_entity_name = True
    _attr_name = None
    _attr_device_class = MediaPlayerDeviceClass.SPEAKER

    def __init__(self, coordinator: FamilyHubCoordinator, key: Device) -> None:
        super().__init__(coordinator)
        self._key = key
        self._loud = UNMUTED
        self._pressed: dict[str, Any] = {}
        self._pressed_at = dt_util.utcnow()
        self._attr_unique_id = identity(coordinator.config_entry, key)
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, self._attr_unique_id)}, manufacturer="FamilyHub", model=MODELS.get(key[0]), name=key[1]
        )
        self._show()

    @property
    def available(self) -> bool:
        """FamilyHub is open there, and the server answers."""
        return super().available and self._key in self.coordinator.data

    @callback
    def _handle_coordinator_update(self) -> None:
        self._show()
        super()._handle_coordinator_update()

    def _show(self) -> None:
        row = self.coordinator.data.get(self._key)
        if row is None:
            return
        # An answer from before the press would put the old value back for a moment.
        if row["at"] > self._pressed_at + DONE:
            self._pressed = {}
        row = {**row, **self._pressed}
        track = row["track"] or {}
        playing = row["playing"] or row["status"] == "buffering"
        same = self._attr_media_content_id == track.get("id")
        self._attr_state = MediaPlayerState.PLAYING if playing else MediaPlayerState.PAUSED if track else MediaPlayerState.IDLE
        self._attr_media_content_id = track.get("id")
        self._attr_media_content_type = MediaType.MUSIC if track else None
        self._attr_media_title = track.get("title")
        self._attr_media_artist = track.get("channel")
        self._attr_media_duration = row["duration"] and round(row["duration"])
        self._attr_media_image_url = f"/api/artwork/{track['id']}" if track and RECORDING.fullmatch(track["id"]) else None
        self._attr_volume_level = row["volume"]
        self._attr_is_volume_muted = None if row["volume"] is None else row["volume"] == 0
        self._attr_shuffle = row["shuffle"]
        self._attr_repeat = row["repeat_mode"]
        self._attr_supported_features = ALWAYS
        for action in row["accepts"]:
            self._attr_supported_features |= ACCEPTS.get(action, Feature(0))
        self._show_position(row, playing, same)

    def _show_position(self, row: dict[str, Any], playing: bool, same: bool) -> None:
        """Home Assistant counts on by itself from the last place it was told."""
        if row["position"] is None:
            self._attr_media_position = self._attr_media_position_updated_at = None
            return
        at = row["at"]
        if same and self._attr_media_position is not None and self._attr_media_position_updated_at is not None:
            counted = (at - self._attr_media_position_updated_at).total_seconds() if playing else 0
            if abs(self._attr_media_position + counted - row["position"]) <= DRIFT:
                return
        self._attr_media_position = round(row["position"])
        self._attr_media_position_updated_at = at

    async def _press(self, action: str, shown: dict[str, Any] | None = None, **values: Any) -> None:
        """Passes a press on and shows its result at once."""
        with _told():
            await self.coordinator.hub.control(self.coordinator.data[self._key]["id"], action, **values)
        self._pressed, self._pressed_at = {**self._pressed, **shown} if shown else {}, dt_util.utcnow()
        self._show()
        self.async_write_ha_state()
        await self.coordinator.async_follow()

    def _from_here(self, playing: bool) -> dict[str, Any]:
        """The song stands still, or goes on, at the place it has reached."""
        now, position = dt_util.utcnow(), self._attr_media_position
        if position is not None and self._attr_state == MediaPlayerState.PLAYING and self._attr_media_position_updated_at:
            position += (now - self._attr_media_position_updated_at).total_seconds()
        return dict(playing=playing, status="playing" if playing else "paused", position=position, at=now)

    async def _start(self, **wish: str) -> None:
        with _told():
            await self.coordinator.hub.play(self.coordinator.data[self._key]["id"], **wish)
        self._pressed = {}
        await self.coordinator.async_follow()

    async def async_media_play(self) -> None:
        """Goes on with the song. A device without one gets the Daily mix."""
        if self._attr_media_content_id:
            await self._press("play", self._from_here(True))
        else:
            await self._start()

    async def async_media_pause(self) -> None:
        """Pauses the music."""
        await self._press("pause", self._from_here(False))

    async def async_media_stop(self) -> None:
        """Pauses the music, and the other devices of this person stop showing it."""
        await self._press("stop", self._from_here(False))

    async def async_media_next_track(self) -> None:
        """Skips to the next song."""
        await self._press("next")

    async def async_media_previous_track(self) -> None:
        """Goes back to the start of the song, or to the one before."""
        await self._press("previous")

    async def async_media_seek(self, position: float) -> None:
        """Goes to a place in the song."""
        await self._press("seek", dict(position=position, at=dt_util.utcnow()), position=position)

    async def async_set_volume_level(self, volume: float) -> None:
        """Sets the volume of the device."""
        volume = round(volume, 2)
        await self._press("volume", dict(volume=volume), value=volume)

    async def async_mute_volume(self, mute: bool) -> None:
        """Turns the volume to zero, and back to what it was."""
        if mute and self._attr_volume_level:
            self._loud = self._attr_volume_level
            await self.async_set_volume_level(0)
        elif not mute and not self._attr_volume_level:
            await self.async_set_volume_level(self._loud)

    async def async_set_shuffle(self, shuffle: bool) -> None:
        """Switches shuffle on or off."""
        await self._press("shuffle", dict(shuffle=shuffle), value=shuffle)

    async def async_set_repeat(self, repeat: RepeatMode) -> None:
        """Repeats nothing, the list or the song."""
        await self._press("repeat", dict(repeat_mode=str(repeat)), value=str(repeat))

    async def async_play_media(self, media_type: MediaType | str, media_id: str, **kwargs: Any) -> None:
        """Plays something from the media browser, or music by its name."""
        if kwargs.get(ATTR_MEDIA_ENQUEUE) in (MediaPlayerEnqueue.ADD, MediaPlayerEnqueue.NEXT):
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="no_queue")
        if media_id.startswith(("media-source:", "http:", "https:", "/")):
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="own_music")
        kind, _, key = media_id.partition(":")
        await self._start(**(dict(id=media_id) if key and kind in CLASSES else dict(query=media_id, type=ASKED.get(media_type, "any"))))

    async def async_browse_media(
        self, media_content_type: MediaType | str | None = None, media_content_id: str | None = None
    ) -> BrowseMedia:
        """The person's playlists, artists, albums and genres."""
        with _told(BrowseError):
            return await browse(self.coordinator.hub, media_content_id, self.hass.config.language, self.get_browse_image_url)

    async def async_search_media(self, query: SearchMediaQuery) -> SearchMedia:
        """Music by its name."""
        with _told(SearchError):
            return SearchMedia(result=await search(self.coordinator.hub, query, self.get_browse_image_url))

    async def async_get_media_image(self) -> tuple[bytes | None, str | None]:
        """The cover of the song. Home Assistant fetches it, because it takes the key."""
        return await self.coordinator.hub.cover(self._attr_media_content_id)

    async def async_get_browse_image(
        self, media_content_type: str, media_content_id: str, media_image_id: str | None = None
    ) -> tuple[bytes | None, str | None]:
        """A cover in the media browser."""
        return await self.coordinator.hub.cover(media_image_id)
