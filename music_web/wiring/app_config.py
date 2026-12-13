"""Reads the music server configuration and the stored profile password hashes."""
import json, os

from .app_settings import DEFAULTS
from ..state import state_path
from ..logs import swallowed


def load_config(test_config):
    cfg = dict(DEFAULTS)
    path = os.environ.get("FAMILYHUB_MUSIC_CONFIG")
    if test_config is None and path:
        with open(path, encoding="utf-8") as fh:
            cfg.update(json.load(fh))
    cfg.update(test_config or {})
    if not cfg.get("SECRET_KEY"):
        with open(cfg["SECRET_FILE"], encoding="utf-8") as fh:
            cfg["SECRET_KEY"] = fh.read().strip()
    if len(cfg["SECRET_KEY"]) < 32:
        raise RuntimeError("the secret must be at least 32 characters")
    return cfg


def load_password_hashes(cfg):
    password_file = state_path(cfg, ".profile-passwords.json")
    password_hashes = dict(cfg["PROFILE_PASSWORD_HASHES"])
    try:
        saved = json.loads(password_file.read_text(encoding="utf-8"))
        password_hashes.update({key: value for key, value in saved.items() if isinstance(key, str) and isinstance(value, str)})
    except (OSError, ValueError, AttributeError) as error:
        swallowed(__name__, "load_password_hashes", error)
    return password_file, password_hashes
