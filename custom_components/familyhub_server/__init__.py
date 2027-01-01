"""FamilyHub in Home Assistant: every device on which FamilyHub is open is a media player."""
from __future__ import annotations

from homeassistant.const import CONF_API_KEY, CONF_URL, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.device_registry import DeviceEntry

from .api import FamilyHub
from .const import DOMAIN
from .coordinator import FamilyHubConfigEntry, FamilyHubCoordinator
from .media_player import identity

PLATFORMS = [Platform.MEDIA_PLAYER]


async def async_setup_entry(hass: HomeAssistant, entry: FamilyHubConfigEntry) -> bool:
    """Starts asking for the devices of one person."""
    hub = FamilyHub(async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_API_KEY], hass.config.language)
    entry.runtime_data = FamilyHubCoordinator(hass, entry, hub)
    await entry.runtime_data.async_config_entry_first_refresh()
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: FamilyHubConfigEntry) -> bool:
    """Stops asking."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_config_entry_device(hass: HomeAssistant, entry: FamilyHubConfigEntry, device: DeviceEntry) -> bool:
    """Lets a person delete a device they no longer use. One on which FamilyHub is open would come straight back."""
    return not any((DOMAIN, identity(entry, key)) in device.identifiers for key in entry.runtime_data.data)
