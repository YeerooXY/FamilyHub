"""Asks FamilyHub every few seconds which devices are open and what they play."""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.debounce import Debouncer
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import CannotConnect, FamilyHub, FamilyHubError, InvalidKey
from .const import DOMAIN, LOGGER

# While FamilyHub is open somewhere, while it is not, and for a few seconds after a press.
OPEN, CLOSED, SOON = timedelta(seconds=5), timedelta(seconds=15), timedelta(seconds=2)
FOLLOW = timedelta(seconds=10)
# A device has carried a press out and said so after about this long.
SETTLED = 1.0

type FamilyHubConfigEntry = ConfigEntry[FamilyHubCoordinator]
type Device = tuple[str, str]


class FamilyHubCoordinator(DataUpdateCoordinator[dict[Device, dict[str, Any]]]):
    """The open devices of one person by kind and name. Their ids change with every start of the app."""

    config_entry: FamilyHubConfigEntry

    def __init__(self, hass: HomeAssistant, entry: FamilyHubConfigEntry, hub: FamilyHub) -> None:
        self._settle = Debouncer(hass, LOGGER, cooldown=SETTLED, immediate=False)
        super().__init__(
            hass, LOGGER, config_entry=entry, name=DOMAIN, update_interval=OPEN, request_refresh_debouncer=self._settle
        )
        self.hub = hub
        self._follow_until = dt_util.utcnow()

    async def async_follow(self) -> None:
        """Looks at what a press sets off. Music that was asked for takes a moment to start."""
        self._follow_until = dt_util.utcnow() + FOLLOW
        self._settle.async_cancel()
        await self.async_request_refresh()

    async def _async_update_data(self) -> dict[Device, dict[str, Any]]:
        try:
            rows = await self.hub.devices()
        except InvalidKey as error:
            raise ConfigEntryAuthFailed(str(error)) from error
        except CannotConnect as error:
            raise UpdateFailed(translation_domain=DOMAIN, translation_key="no_answer") from error
        except FamilyHubError as error:
            raise UpdateFailed(str(error)) from error
        now = dt_util.utcnow()
        self.update_interval = SOON if now < self._follow_until else OPEN if rows else CLOSED
        # Of two devices with one name, the one with the music counts. The id only keeps the choice from changing back and forth.
        return {
            (row["kind"], row["name"]): {**row, "at": now - timedelta(seconds=row["age"])}
            for row in sorted(rows, key=lambda row: (row["playing"], row["active"], row["id"]))
        }
