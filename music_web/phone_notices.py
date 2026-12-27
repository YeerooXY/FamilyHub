"""Messages that reach a phone while FamilyHub is closed (27 Dec 2026).

The iPhone app is installed privately, and Apple allows its own push only for paid accounts. So the messages go through
ntfy, a small notification server on the same machine, and the free ntfy app on the phone. Each person has a channel of
their own with a name nobody can guess; only FamilyHub may write to it. Without PHONE_NOTICES in the settings
({"public": address for phones, "internal": address on this machine, "token": ...}) the whole part stays off."""
import hashlib
import hmac
import json
import logging
import threading
from urllib.request import Request, urlopen

from flask import g, jsonify

log = logging.getLogger("familyhub.phone")
TEXTS = {"en": {"asked": "{0} asked you to do the shopping", "test": "Notifications work on this phone."},
         "hu": {"asked": "{0} megkért, hogy vásárolj be", "test": "Az értesítések működnek ezen a telefonon."}}


class PhoneNotices:
    def __init__(self, cfg, store):
        self.settings, self.secret, self.store = cfg.get("PHONE_NOTICES") or {}, cfg["SECRET_KEY"], store
        with store.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS phone_languages (user TEXT PRIMARY KEY, language TEXT NOT NULL)")

    @property
    def available(self):
        return all(self.settings.get(key) for key in ("public", "internal", "token"))

    def channel(self, user):
        secret = self.secret if isinstance(self.secret, bytes) else str(self.secret).encode()
        return "fh-" + hmac.new(secret, b"phone notices\0" + user.encode(), hashlib.sha256).hexdigest()[:24]

    def keep_language(self, user, language):
        with self.store.lock, self.store.connect() as db:
            db.execute("INSERT OR REPLACE INTO phone_languages VALUES (?, ?)", (user, language))

    def _language(self, user):
        with self.store.lock, self.store.connect() as db:
            row = db.execute("SELECT language FROM phone_languages WHERE user = ?", (user,)).fetchone()
        return row[0] if row and row[0] in TEXTS else "en"

    def send(self, user, text, *values):
        """True when the notification server took the message."""
        if not self.available:
            return False
        message = {"topic": self.channel(user), "title": "FamilyHub", "message": TEXTS[self._language(user)][text].format(*values),
                   "click": "familyhub://groceries"}
        request = Request(self.settings["internal"], data=json.dumps(message).encode(), method="POST",
                          headers={"Authorization": "Bearer " + self.settings["token"], "Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=8):
                return True
        except (OSError, ValueError) as problem:  # never the channel's name: whoever knows it can read it
            log.warning("a phone message was not sent: %s", type(problem).__name__)
            return False

    def send_later(self, user, text, *values):
        if self.available:
            threading.Thread(target=self.send, args=(user, text, *values), name="phone-notice", daemon=True).start()


def register(app, cfg, store, require_family, body, api_error, fresh):
    notices = PhoneNotices(cfg, store)

    @app.get("/api/phone-notices")
    def phone_notices():
        require_family()
        if not notices.available:
            return fresh(jsonify(available=False))
        return fresh(jsonify(available=True, server=notices.settings["public"], channel=notices.channel(g.user)))

    @app.post("/api/phone-notices/test")
    def phone_notices_test():
        """A message to one's own phone. It also keeps the language the later ones are written in."""
        require_family()
        language = body(limit=256).get("language")
        if language not in TEXTS:
            raise api_error("Choose a language.")
        notices.keep_language(g.user, language)
        if not notices.send(g.user, "test"):
            raise api_error("The message could not be sent. Try again later.", 503)
        return fresh(jsonify(sent=True))

    return notices
