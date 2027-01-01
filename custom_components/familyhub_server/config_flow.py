"""The form that connects Home Assistant with one person's music."""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_API_KEY, CONF_URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig, TextSelectorType

from .api import CannotConnect, FamilyHub, FamilyHubError, InvalidKey, server_address
from .const import DOMAIN

ADDRESS = {vol.Required(CONF_URL): TextSelector(TextSelectorConfig(type=TextSelectorType.URL))}
KEY = {vol.Required(CONF_API_KEY): TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))}


class FamilyHubConfigFlow(ConfigFlow, domain=DOMAIN):
    """Asks for the server's address and an access key."""

    VERSION = 1

    def __init__(self) -> None:
        self._errors: dict[str, str] = {}
        self._words: dict[str, str] = {}

    async def _owner(self, data: dict[str, Any]) -> dict[str, str] | None:
        """The person behind the key. Without one, the form says why."""
        self._errors, self._words = {}, {}
        address = server_address(data[CONF_URL])
        if address is None:
            self._errors[CONF_URL] = "invalid_address"
            return None
        data[CONF_URL], data[CONF_API_KEY] = address, data[CONF_API_KEY].strip()
        hub = FamilyHub(async_get_clientsession(self.hass), address, data[CONF_API_KEY], self.hass.config.language)
        try:
            return await hub.owner()
        except InvalidKey:
            self._errors[CONF_API_KEY] = "invalid_key"
        except (CannotConnect, KeyError):
            self._errors["base"] = "cannot_connect"
        except FamilyHubError as error:
            # The server only answers to its own name.
            self._errors["base"] = "wrong_address" if error.status == 400 else "refused"
            self._words["reason"] = str(error)
        return None

    def _is_same_person(self, owner: dict[str, str], unique_id: str | None) -> bool:
        if owner["id"] == unique_id:
            return True
        self._errors[CONF_API_KEY] = "other_person"
        self._words["other"] = owner["name"]
        return False

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """The first connection of a person."""
        if user_input is not None and (owner := await self._owner(user_input)):
            await self.async_set_unique_id(owner["id"])
            self._abort_if_unique_id_configured()
            return self.async_create_entry(title=owner["name"], data=user_input)
        return self._form("user", ADDRESS | KEY, user_input)

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The key was removed in FamilyHub."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """A new key for the same person."""
        entry = self._get_reauth_entry()
        if user_input is not None:
            data = {**entry.data, **user_input}
            if (owner := await self._owner(data)) and self._is_same_person(owner, entry.unique_id):
                return self.async_update_reload_and_abort(entry, data=data)
        return self._form("reauth_confirm", KEY, user_input, person=entry.title)

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Another address, another key, or both."""
        entry = self._get_reconfigure_entry()
        if (
            user_input is not None
            and (owner := await self._owner(user_input))
            and self._is_same_person(owner, entry.unique_id)
        ):
            return self.async_update_reload_and_abort(entry, data=user_input)
        return self._form("reconfigure", ADDRESS | KEY, user_input or entry.data, person=entry.title)

    def _form(self, step: str, fields: dict[Any, Any], filled: Mapping[str, Any] | None, **words: str) -> ConfigFlowResult:
        return self.async_show_form(
            step_id=step,
            data_schema=self.add_suggested_values_to_schema(vol.Schema(fields), filled),
            errors=self._errors,
            description_placeholders={**words, **self._words},
        )
