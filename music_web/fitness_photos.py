"""Photos kept with personal records. Each profile sees only its own; the id is derived on the phone from the exercise and the
moment the record set was logged, so a photo needs no change to the saved lift."""
from hashlib import sha256
from io import BytesIO
import re

from flask import g, jsonify, request, send_file

ID = re.compile(r"[a-f0-9]{32}")
PHOTO_LIMIT = 900 * 1024  # under the 1 MB default body limit; the phone sends a 1280 px JPEG
MAX_PHOTOS = 500


def jpeg(data):
    return len(data) >= 16 and data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9")


class PhotoStore:
    def __init__(self, store):
        self.store = store
        with store.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS photos (owner TEXT NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (owner, id))")

    def ids(self, owner):
        with self.store.lock, self.store.connect() as db:
            return [row[0] for row in db.execute("SELECT id FROM photos WHERE owner = ? ORDER BY id", (owner,))]

    def get(self, owner, id):
        with self.store.lock, self.store.connect() as db:
            row = db.execute("SELECT data FROM photos WHERE owner = ? AND id = ?", (owner, id)).fetchone()
        return bytes(row[0]) if row else None

    def put(self, owner, id, data):
        """Saves or replaces a photo. Returns None when the profile already keeps the most photos allowed."""
        with self.store.lock, self.store.connect() as db:
            known = db.execute("SELECT 1 FROM photos WHERE owner = ? AND id = ?", (owner, id)).fetchone()
            if not known and db.execute("SELECT COUNT(*) FROM photos WHERE owner = ?", (owner,)).fetchone()[0] >= MAX_PHOTOS:
                return None
            db.execute("INSERT OR REPLACE INTO photos VALUES (?, ?, ?)", (owner, id, data))
        return not known

    def delete(self, owner, id):
        with self.store.lock, self.store.connect() as db:
            return db.execute("DELETE FROM photos WHERE owner = ? AND id = ?", (owner, id)).rowcount > 0


def register(app, store, require_family, api_error):
    photos = PhotoStore(store)

    def checked(photo_id):
        if not ID.fullmatch(photo_id):
            raise api_error("Invalid photo id.")
        return photo_id

    @app.get("/api/fitness/photos")
    def fitness_photos():
        require_family()
        response = jsonify(ids=photos.ids(g.user))
        response.cache_control.no_store = True
        return response

    @app.get("/api/fitness/photos/<photo_id>")
    def fitness_photo(photo_id):
        require_family()
        data = photos.get(g.user, checked(photo_id))
        if data is None:
            raise api_error("Photo not found.", 404)
        response = send_file(BytesIO(data), mimetype="image/jpeg", etag=sha256(data).hexdigest(), max_age=86400 * 30)
        response.cache_control.public = None
        response.cache_control.private = True
        response.vary.add("Cookie")
        return response

    @app.put("/api/fitness/photos/<photo_id>")
    def fitness_photo_put(photo_id):
        require_family()
        checked(photo_id)
        data = request.get_data()
        if len(data) > PHOTO_LIMIT:
            raise api_error("Use a photo of up to 900 KB.", 413)
        if not jpeg(data):
            raise api_error("Use a JPEG photo.")
        created = photos.put(g.user, photo_id, data)
        if created is None:
            raise api_error("You keep the most record photos allowed. Remove one first.", 409)
        return jsonify(ok=True), 201 if created else 200

    @app.delete("/api/fitness/photos/<photo_id>")
    def fitness_photo_delete(photo_id):
        require_family()
        if not photos.delete(g.user, checked(photo_id)):
            raise api_error("Photo not found.", 404)
        return jsonify(ok=True)
