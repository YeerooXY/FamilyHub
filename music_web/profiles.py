"""Profiles for an explicitly enabled private family server."""
from copy import deepcopy
import hashlib
import re
import secrets
import math
import time
from datetime import datetime, timezone

from .state import CachedJSON, StateWriter, state_path, wait_for_write


class ProfileError(ValueError):
    pass


class ProfileConflict(ProfileError):
    """Another device saved a newer Movies list order. The caller reloads the preferences and confirms again."""


# Movies customisation (round 5). Lists are validated as complete orders; scalar keys merge without a revision.
MOVIE_HOME_ROWS = ("continue", "list", "recent", "series", "movies", "collections", "genres")
MOVIE_TITLE_SECTIONS = ("episodes", "related", "cast")
MOVIE_UI_CHOICES = {"resumeStyle": ("landscape", "poster"), "resumePress": ("resume", "title"),
                    "titleBackground": ("backdrop", "blurred", "plain")}
MOVIE_UI_FLAGS = ("banner", "resumePrompt", "spoilerBlur", "oled")
MOVIE_UI_LISTS = ("rows", "titleSections")


def file_version(path):
    stat = path.stat()
    return stat.st_mtime_ns, stat.st_size, stat.st_ino


class ProfileStore:
    COLORS = ("#bba8ff", "#7fc8f8", "#96d6ab", "#f5b98d", "#eea9ca", "#e6d279")

    def __init__(self, workspace, seeds, clock=time.time, *, writer=None):
        self.clock = clock
        self.path = state_path(workspace, ".family-profiles.json")
        self.playback_dir = state_path(workspace, ".playback-state")
        self.files = CachedJSON(writer or StateWriter())
        if self.files.read(self.path) is None:
            profiles = []
            for name in sorted(set(seeds)):
                if len(profiles) >= 12:
                    raise ProfileError("Family mode supports up to 12 profiles.")
                profiles.append(self.profile(name, name, len(profiles)))
            self.write({"profiles": profiles, "preferences": {}})
        if writer is not None:
            writer.watch(self.files.refresh)

    def profile(self, profile_id, name, index):
        return {"id": profile_id, "name": name, "color": self.COLORS[index % len(self.COLORS)]}

    def _load(self):
        return self.files.read(self.path)

    def read(self):
        return deepcopy(self._load())

    def write(self, data):
        wait_for_write(self.files.write(self.path, deepcopy(data)))

    def list(self):
        return [self._public_profile(profile) for profile in self._load()["profiles"]]

    @staticmethod
    def _public_profile(profile):
        profile = deepcopy(profile)
        digest = profile.get("image_sha256", "")
        if isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest):
            owner = hashlib.sha256(profile["id"].encode()).hexdigest()
            profile["image_url"] = f"/api/profile-images/{owner}/{digest}.jpg"
        return profile

    def set_image(self, profile_id, digest):
        if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ProfileError("Invalid profile image.")
        self.get(profile_id)
        data = self.read()
        profile = next(p for p in data["profiles"] if p["id"] == profile_id)
        profile["image_sha256"] = digest
        self.write(data)
        return self.get(profile_id)

    def get(self, profile_id):
        return self._public_profile(self._find(profile_id, self._load()))

    @staticmethod
    def _find(profile_id, data):
        if not isinstance(profile_id, str):
            raise ProfileError("Choose a family profile.")
        profile = next((p for p in data["profiles"] if p["id"] == profile_id), None)
        if profile is None:
            raise ProfileError("This profile was not found. Choose a family profile.")
        return profile

    @staticmethod
    def _validated_name(name):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64 or any(ord(c) < 32 or ord(c) == 127 for c in name):
            raise ProfileError("Enter a profile name of 1 to 64 characters.")
        return name.strip()

    def create(self, name):
        name = self._validated_name(name)
        data = self.read()
        if len(data["profiles"]) >= 12:
            raise ProfileError("You can create up to 12 family profiles.")
        if any(p["name"].casefold() == name.casefold() for p in data["profiles"]):
            raise ProfileError("A profile with this name already exists.")
        profile = self.profile(secrets.token_urlsafe(16), name, len(data["profiles"]))
        data["profiles"].append(profile)
        self.write(data)
        return profile

    def set_name(self, profile_id, name):
        name = self._validated_name(name)
        data = self.read()
        profile = self._find(profile_id, data)
        if any(p["id"] != profile_id and p["name"].casefold() == name.casefold() for p in data["profiles"]):
            raise ProfileError("A profile with this name already exists.")
        if profile["name"] != name:
            profile["name"] = name
            self.write(data)
        return self._public_profile(profile)

    @staticmethod
    def _movie_ui_valid(key, value):
        if key in MOVIE_UI_FLAGS:
            return type(value) is bool
        if key in MOVIE_UI_CHOICES:
            return isinstance(value, str) and value in MOVIE_UI_CHOICES[key]
        if key == "rows":
            return (isinstance(value, list) and all(isinstance(row, dict) and set(row) == {"id", "visible"} and type(row["visible"]) is bool for row in value)
                    and sorted(str(row.get("id")) for row in value) == sorted(MOVIE_HOME_ROWS))
        if key == "titleSections":
            return isinstance(value, list) and sorted(str(name) for name in value) == sorted(MOVIE_TITLE_SECTIONS)
        return False

    def _movie_ui_changes(self, changes, preferences):
        """Merge the changed keys into the saved settings. None resets a key. A list order needs the revision the user saw."""
        ui = changes.get("movie_ui")
        if not isinstance(ui, dict) or not ui or any(value is not None and not self._movie_ui_valid(key, value) for key, value in ui.items()):
            raise ProfileError("Choose a supported Movies setting.")
        revision = preferences.get("movie_ui_revision", 0)
        lists = bool(set(ui) & set(MOVIE_UI_LISTS))
        sent = changes.get("movie_ui_revision")
        if sent is not None and type(sent) is not int:
            raise ProfileError("Movies layout revision must be a whole number.")
        if lists and sent is None:
            raise ProfileError("Reload your Movies layout and try again.")
        if lists and sent != revision:
            raise ProfileConflict("Your Movies layout changed on another device. Review the current layout and save again.")
        merged = dict(preferences.get("movie_ui", {}))
        for key, value in ui.items():
            if value is None:
                merged.pop(key, None)
            else:
                merged[key] = value
        return {"movie_ui": merged, **({"movie_ui_revision": revision + 1} if lists else {})}

    def preferences(self, profile_id, changes=None):
        data = self._load() if changes is None else self.read()
        self._find(profile_id, data)
        preferences = {"listening_history_paused": False, "volume": 1, "shuffle": False, "auto_dj": True, "crossfade_seconds": 6, "volume_level": "normal", "spotify_subscribed": None, "repeat_mode": "off",
                       **deepcopy(data["preferences"].get(profile_id, {}))}
        if changes is not None:
            if not changes or set(changes) - {"listening_history_paused", "volume", "shuffle", "auto_dj", "crossfade_seconds", "volume_level", "spotify_subscribed", "repeat_mode", "movie_ui", "movie_ui_revision"}:
                raise ProfileError("Choose a supported profile preference.")
            if "movie_ui" in changes or "movie_ui_revision" in changes:
                if "movie_ui" not in changes:
                    raise ProfileError("Choose a supported Movies setting.")
                changes = {**{key: value for key, value in changes.items() if not key.startswith("movie_ui")},
                           **self._movie_ui_changes(changes, preferences)}
            if "volume" in changes and (type(changes["volume"]) not in (float, int) or not 0 <= changes["volume"] <= 1):
                raise ProfileError("Volume must be between 0 and 1.")
            if "listening_history_paused" in changes and type(changes["listening_history_paused"]) is not bool:
                raise ProfileError("Pause history must be true or false.")
            if changes.get('listening_history_paused') is False and preferences['listening_history_paused']:
                preferences['listening_history_resumed_at'] = datetime.fromtimestamp(self.clock(), timezone.utc).isoformat()
            if "shuffle" in changes and type(changes["shuffle"]) is not bool:
                raise ProfileError("Shuffle must be true or false.")
            if "auto_dj" in changes and type(changes["auto_dj"]) is not bool:
                raise ProfileError("Auto DJ must be true or false.")
            if "crossfade_seconds" in changes and (type(changes["crossfade_seconds"]) is not int or not 0 <= changes["crossfade_seconds"] <= 12):
                raise ProfileError("Crossfade must be 0 to 12 seconds.")
            if "volume_level" in changes and changes["volume_level"] not in ("loud", "normal", "quiet"):
                raise ProfileError("Choose Loud, Normal or Quiet volume level.")
            if "repeat_mode" in changes and changes["repeat_mode"] not in ("off", "all", "one"):
                raise ProfileError("Choose repeat off, all or one.")
            if "spotify_subscribed" in changes and type(changes["spotify_subscribed"]) is not bool:
                raise ProfileError("Spotify subscription must be true or false.")
            if "spotify_subscribed" in changes and changes["spotify_subscribed"] != preferences["spotify_subscribed"]:
                # The answer and its history change in one write; repeated answers add no event.
                events = data.setdefault("subscription_history", {}).setdefault(profile_id, [])
                events.append({"at": int(self.clock() * 1000), "subscribed": changes["spotify_subscribed"]})
                del events[:-500]  # shortcut: keeps the latest 500 answers, raise the cap if ever needed
            preferences.update(changes)
            data["preferences"][profile_id] = preferences
            self.write(data)
        preferences.pop("movie_dismissals", None)
        return preferences

    def subscription_history(self):
        return {user: [dict(event) for event in events]
                for user, events in self.read().get("subscription_history", {}).items()}

    def movie_dismissals(self, profile_id, kind=None, item=None, marker=None):
        if kind is None:
            return deepcopy(self._load()["preferences"].get(profile_id, {}).get("movie_dismissals", {}))
        data = self.read()
        self._find(profile_id, data)
        hidden = data["preferences"].setdefault(profile_id, {}).setdefault("movie_dismissals", {})
        entries = hidden.setdefault(kind, {})
        entries.pop(item, None)
        entries[item] = marker
        # Keep the latest 100 removals of each kind.
        for old in list(entries)[:-100]:
            del entries[old]
        self.write(data)

    def movie_hearts(self, title, profile_id=None, hearts=None):
        """What the family gave a film or a series: one to five hearts each. With a profile, that person's answer is saved first."""
        if profile_id is not None:
            data = self.read()
            self._find(profile_id, data)
            data.setdefault("movie_hearts", {}).setdefault(title, {})[profile_id] = hearts
            self.write(data)
        data = self._load()
        given = data.get("movie_hearts", {}).get(title, {})
        return [dict(profile_id=p["id"], name=p["name"], hearts=given[p["id"]]) for p in data["profiles"] if p["id"] in given]

    def playback(self, profile_id, value=None):
        self.get(profile_id)
        path = self.playback_dir / (hashlib.sha256(profile_id.encode()).hexdigest() + '.json')
        if value is not None:
            ids = value.get("track_ids") if isinstance(value, dict) else None
            index = value.get("index") if isinstance(value, dict) else None
            position = value.get("position") if isinstance(value, dict) else None
            if (not isinstance(ids, list) or not 1 <= len(ids) <= 1000
                    or any(not isinstance(i, str) or not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", i) for i in ids)
                    or type(index) is not int or not 0 <= index < len(ids)
                    or type(position) not in (int, float) or not math.isfinite(position) or not 0 <= position <= 86400):
                raise ProfileError("Invalid saved playback position.")
            value = {"track_ids": ids, "index": index, "position": position, "updated_at": int(time.time() * 1000),
                     **({"radio": True} if value.get("radio") is True else {})}
            wait_for_write(self.files.write(path, deepcopy(value)))
            return value
        saved = self.files.read(path)
        return deepcopy(saved if saved is not None else self._load().get('playback', {}).get(profile_id))
