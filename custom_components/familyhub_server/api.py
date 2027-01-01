"""What a program with an access key can ask a FamilyHub server (docs/SECURITY_REVIEW.md, "Access keys")."""
from __future__ import annotations

import asyncio
import re
from typing import Any

import aiohttp
from yarl import URL

RECORDING = re.compile(r"[A-Za-z0-9_-]{11}")
# A song the library lacks is looked up on YouTube first.
SEARCH_SECONDS = 25


class FamilyHubError(Exception):
    """The server refused. Its words are for the person, in the language of Home Assistant."""

    def __init__(self, text: str = "", status: int = 0) -> None:
        super().__init__(text)
        self.status = status


class InvalidKey(FamilyHubError):
    """The key is wrong, or was removed."""


class CannotConnect(FamilyHubError):
    """Nothing answered, or something that is not FamilyHub."""


def server_address(text: str) -> str | None:
    """Scheme, host and port of an address as people type it, or None."""
    text = text.strip()
    try:
        url = URL(text if "://" in text else f"https://{text}")
        return str(url.origin()) if url.scheme in ("http", "https") and re.fullmatch(r"[\w.:-]+", url.host or "") else None
    except ValueError:
        return None


class FamilyHub:
    """The music of one person on one server."""

    def __init__(self, session: aiohttp.ClientSession, address: str, key: str, language: str) -> None:
        self._session = session
        self._address = address
        self._headers = {"Authorization": f"Bearer {key}", "Accept-Language": language}

    async def _ask(self, method: str, path: str, seconds: float = 10, **request: Any) -> dict[str, Any]:
        try:
            async with (
                asyncio.timeout(seconds),
                self._session.request(method, self._address + path, headers=self._headers, **request) as answer,
            ):
                try:
                    data = await answer.json()
                except (aiohttp.ContentTypeError, ValueError):
                    data = None
        except (TimeoutError, aiohttp.ClientError) as error:
            raise CannotConnect(f"{type(error).__name__}: {error}") from error
        if not isinstance(data, dict):
            raise CannotConnect(f"The answer is not FamilyHub's (status {answer.status})")
        if answer.status == 401:
            raise InvalidKey(data.get("error"))
        if answer.status >= 400:
            raise FamilyHubError(data.get("error") or f"FamilyHub refused (status {answer.status})", answer.status)
        return data

    async def owner(self) -> dict[str, str]:
        """The person whose key this is: id and name."""
        return (await self._ask("GET", "/api/access-keys/mine"))["profile"]

    async def devices(self) -> list[dict[str, Any]]:
        """The devices on which this person has FamilyHub open."""
        return (await self._ask("GET", "/api/playback/devices"))["devices"]

    async def control(self, device: str, action: str, **values: Any) -> None:
        """A press on a device: play, pause, next, previous, stop, seek (position), volume, shuffle or repeat (value)."""
        await self._ask("POST", "/api/playback/control", json={"to": device, "action": action, **values})

    async def play(self, device: str, **wish: str) -> None:
        """Music by `query` and `type`, or by the `id` of something `find` answered. Without either, whatever suits."""
        await self._ask("POST", "/api/playback/play", SEARCH_SECONDS, json={"device": device, **wish})

    async def find(self, **wish: str | int) -> list[dict[str, Any]]:
        """What a name can mean, the best first, or everything of one `type`."""
        return (await self._ask("GET", "/api/playback/find", SEARCH_SECONDS, params=wish))["results"]

    async def cover(self, recording: str | None) -> tuple[bytes | None, str | None]:
        """The picture of a song and its kind, or twice None."""
        if not recording or not RECORDING.fullmatch(recording):
            return None, None
        try:
            async with (
                asyncio.timeout(20),
                self._session.get(f"{self._address}/api/artwork/{recording}", headers=self._headers) as answer,
            ):
                return (await answer.read(), answer.content_type) if answer.status == 200 else (None, None)
        except (TimeoutError, aiohttp.ClientError):
            return None, None
