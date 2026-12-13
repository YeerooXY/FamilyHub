"""Store shared files, upload reservations, ownership and download links."""
from dataclasses import dataclass
import hashlib
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time

from werkzeug.security import generate_password_hash

from .state import files_database_path
from .logs import swallowed

SPACES = ('family', 'mine')
BAD_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')
RESERVED = re.compile(r'(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?', re.I)
MAX_NAME, MAX_DEPTH, CHUNK = 120, 12, 1 << 20
# Folders brought in from elsewhere (an old drive) keep their names: longer names and deeper trees are opened as they are.
IMPORTED_NAME, IMPORTED_DEPTH = 255, 32
EXTRA_KEY = re.compile(r'[a-z][a-z0-9-]{0,19}')
EXPIRY_HOURS = (1, 24, 24 * 7, 24 * 30)
GIB = 1 << 30


class FileError(Exception):
    def __init__(self, message, status=400, code=None):
        super().__init__(message)
        self.status = status
        self.code = code


@dataclass
class Upload:
    base: str
    folder: str
    identity: os.stat_result | None
    size: int


def clean_name(value):
    """One file or folder name: no separators, controls, leading dots or Windows-reserved characters."""
    if not isinstance(value, str):
        raise FileError('Give the item a name.')
    name = value.strip().rstrip('. ')
    if not name or len(name) > MAX_NAME or name.startswith(('.', '-')) or BAD_NAME.search(name) or RESERVED.fullmatch(name):
        raise FileError('Use 1 to %d characters and avoid reserved names, / \\ : * ? " < > |, and leading dots or hyphens.' % MAX_NAME)
    return name


def existing_name(value):
    """A name already on an imported drive: kept as it is, but never a separator, a control character or a dot name."""
    if (not isinstance(value, str) or not value or len(value) > IMPORTED_NAME or value in ('.', '..') or value.startswith('.')
            or BAD_NAME.search(value)):
        raise FileError('That item is not available.', 404)
    return value


def clean_path(value, imported=False):
    """A relative path inside a space, as a list of safe names. The empty path is the space itself."""
    if value in (None, '', '/'):
        return []
    if not isinstance(value, str) or len(value) > (IMPORTED_DEPTH * (IMPORTED_NAME + 1) if imported else 2000):
        raise FileError('That folder is not valid.')
    parts = [p for p in value.split('/') if p != '']
    if len(parts) > (IMPORTED_DEPTH if imported else MAX_DEPTH):
        raise FileError('That folder is nested too deeply.')
    return [existing_name(p) if imported else clean_name(p) for p in parts]


def unique_name(folder, name):
    """name, or "name (2).ext" when taken."""
    if not os.path.lexists(os.path.join(folder, name)):
        return name
    stem, dot, ext = name.rpartition('.') if '.' in name.strip('.') else (name, '', '')
    for number in range(2, 1000):
        candidate = f'{stem} ({number}){dot}{ext}'
        if not os.path.lexists(os.path.join(folder, candidate)):
            return candidate
    raise FileError('Too many files share that name.', 409)


def tree_size(folder, budget=5.0):
    """Bytes under a folder, with a time limit for quota checks."""
    total, stop = 0, time.monotonic() + budget
    for base, dirs, names in os.walk(folder):
        for name in names:
            try:
                total += os.lstat(os.path.join(base, name)).st_size
            except OSError as error:
                swallowed(__name__, "tree_size", error)
        if time.monotonic() > stop:
            raise FileError('The server could not check the folder size in time. Try again.', 503)
    return total


class Store:
    """Folders on disk plus the link table. One instance per server."""

    def __init__(self, root, cfg):
        self.root = os.path.realpath(root)
        self.max_upload = int(cfg.get('FILES_MAX_UPLOAD', 500 * GIB))
        self.quota = int(cfg.get('FILES_QUOTA', 0))  # 0: no limit per folder
        self.reserve = int(cfg.get('FILES_FREE_RESERVE', 20 * GIB))
        self.max_link_days = int(cfg.get('FILES_LINK_MAX_DAYS', 30))
        self.public_url = (cfg.get('FILES_PUBLIC_URL') or '').rstrip('/')
        # Imported folders shown to named profiles only (12 Dec 2026: the old drive, for its owner), e.g.
        # {"drive": {"label": "Old drive", "path": "/srv/.../old-4tb", "profiles": ["<profile id>"]}}.
        self.extra = {}
        for key, item in (cfg.get('FILES_EXTRA_SPACES') or {}).items():
            folder = os.path.realpath(str((item or {}).get('path') or ''))
            profiles = [str(p) for p in (item or {}).get('profiles') or []]
            if EXTRA_KEY.fullmatch(key) and key not in SPACES + ('profiles',) and profiles and os.path.isdir(folder):
                self.extra[key] = dict(label=str(item.get('label') or key)[:40], path=folder, profiles=profiles)
        for sub in ('family', 'profiles', '.uploading'):
            folder = os.path.join(self.root, sub)
            if os.path.normcase(os.path.realpath(folder)) != os.path.normcase(folder):
                raise RuntimeError('The files workspace contains a linked directory.')
            os.makedirs(folder, exist_ok=True)
        self.lock = threading.RLock()
        self.uploads: dict[str, Upload] = {}
        database = files_database_path(dict(cfg, FILES_ROOT=self.root, WORKSPACE=self.root))
        self.db = sqlite3.connect(database, check_same_thread=False, isolation_level=None)
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS owners (space TEXT NOT NULL, path TEXT NOT NULL, owner TEXT NOT NULL, PRIMARY KEY (space, path));
            CREATE TABLE IF NOT EXISTS links (
                id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, space TEXT NOT NULL, path TEXT NOT NULL,
                created REAL NOT NULL, expires REAL NOT NULL, max_downloads INTEGER, downloads INTEGER NOT NULL DEFAULT 0,
                password_hash TEXT, revoked INTEGER NOT NULL DEFAULT 0);''')
        for leftover in os.listdir(os.path.join(self.root, '.uploading')):
            os.unlink(os.path.join(self.root, '.uploading', leftover))

    # ---- paths ----
    def extra_spaces(self, user):
        """Imported folders this profile may open, in configuration order."""
        return [dict(space=key, label=item['label']) for key, item in self.extra.items() if user in item['profiles']]

    def imported(self, space):
        return space in self.extra

    def base(self, space, user):
        if space in self.extra:
            if user not in self.extra[space]['profiles']:
                raise FileError('That space is not available.', 404)
            return self.extra[space]['path']
        if space == 'family':
            return os.path.join(self.root, 'family')
        if space == 'mine':
            if user in ('.', '..') or not re.fullmatch(r'[A-Za-z0-9_.@-]{1,80}', user or ''):
                raise FileError('Sign in again to use your files.', 401)
            return os.path.join(self.root, 'profiles', user)
        raise FileError('Unknown space.')

    def resolve(self, space, user, parts, must_exist=True):
        """Absolute path for a validated list of names. Symbolic links anywhere inside are refused."""
        base = self.base(space, user)
        if os.path.normcase(os.path.realpath(base)) != os.path.normcase(base):
            raise FileError('That space is not available.', 404)
        if space not in self.extra:
            os.makedirs(base, exist_ok=True)
        path = base
        for part in parts:
            path = os.path.join(path, part)
            if os.path.islink(path) or getattr(os.path, 'isjunction', lambda _: False)(path):
                raise FileError('That item is not available.', 404)
        if must_exist and not os.path.lexists(path):
            raise FileError('That item no longer exists.', 404)
        real = os.path.realpath(path)
        if os.path.commonpath([real, os.path.realpath(base)]) != os.path.realpath(base):
            raise FileError('That item is not available.', 404)
        if os.name == 'nt' and parts and os.path.lexists(path):
            # Resolve case and short-name aliases before looking up an item's owner in SQLite.
            parts[:] = os.path.relpath(real, base).split(os.sep)
        return path

    # ---- owners (shared folder only) ----
    def set_owner(self, space, parts, user):
        if space == 'family':
            self.db.execute('INSERT OR REPLACE INTO owners VALUES (?,?,?)', ('family', '/'.join(parts), user))

    def owner(self, space, parts):
        if space != 'family':
            return None
        row = self.db.execute('SELECT owner FROM owners WHERE space=? AND path=?', ('family', '/'.join(parts))).fetchone()
        return row[0] if row else None

    def drop_owners(self, space, parts):
        prefix = '/'.join(parts)
        self.db.execute("DELETE FROM owners WHERE space=? AND (path=? OR substr(path,1,?)=?)",
                        (space, prefix, len(prefix) + 1, prefix + '/'))

    def may_change(self, space, parts, user, admin):
        """Private files belong to their profile. In the shared folder the uploader or an administrator may change an item."""
        if space != 'family' or admin:
            return True
        return self.owner(space, parts) in (None, user)

    def may_delete_tree(self, space, parts, user, admin):
        if space != 'family' or admin:
            return True
        prefix = '/'.join(parts) + '/'
        return self.db.execute("SELECT 1 FROM owners WHERE space=? AND substr(path,1,?)=? AND owner<>? LIMIT 1",
                               (space, len(prefix), prefix, user)).fetchone() is None

    def move_owners(self, space, before, after):
        before, after = '/'.join(before), '/'.join(after)
        self.db.execute("UPDATE OR REPLACE owners SET path=? || substr(path, ?) WHERE space=? AND (path=? OR substr(path,1,?)=?)",
                        (after, len(before) + 1, space, before, len(before) + 1, before + '/'))

    # ---- space accounting ----
    def free_bytes(self):
        return shutil.disk_usage(self.root).free

    def check_room(self, base, incoming, quota=True):
        """Check capacity with the store lock held, including admitted uploads. Imported folders have no quota."""
        if incoming > self.max_upload:
            raise FileError('Files can be up to %d GB.' % (self.max_upload // GIB), 413)
        if self.quota and quota:
            pending = sum(upload.size for upload in self.uploads.values() if upload.base == base)
            if tree_size(base) + pending + incoming > self.quota:
                raise FileError('This folder is full (%d GB limit).' % (self.quota // GIB), 507)
        unwritten = incoming
        # Measure staging first so a concurrent write can only make this estimate conservative.
        for temporary, upload in self.uploads.items():
            try:
                staged = os.path.getsize(temporary)
            except FileNotFoundError:
                staged = 0
            unwritten += max(0, upload.size - staged)
        if self.free_bytes() - unwritten < self.reserve:
            raise FileError('The server is nearly out of disk space. Ask the administrator.', 507)

    def invalidate_uploads(self, target):
        """Invalidate destinations under a renamed or deleted path while holding the store lock."""
        target = os.path.normcase(target)
        for upload in self.uploads.values():
            if os.path.commonpath([target, os.path.normcase(upload.folder)]) == target:
                upload.identity = None

    # ---- links ----
    def create_link(self, owner, space, parts, hours, password, max_downloads):
        if hours not in EXPIRY_HOURS or hours > self.max_link_days * 24:
            raise FileError('Choose how long the link works.')
        if max_downloads is not None and (type(max_downloads) is not int or not 1 <= max_downloads <= 1000):
            raise FileError('The download limit is 1 to 1000.')
        if password is not None and (not isinstance(password, str) or not 4 <= len(password) <= 200):
            raise FileError('The password needs 4 to 200 characters.')
        target = self.resolve(space, owner, parts)
        if not os.path.isfile(target):
            raise FileError('Only files can be shared by link.')
        secret = secrets.token_urlsafe(32)
        link_id = secrets.token_hex(8)
        now = time.time()
        self.db.execute('INSERT INTO links (id, secret_hash, owner, space, path, created, expires, max_downloads, password_hash) VALUES (?,?,?,?,?,?,?,?,?)',
                        (link_id, hashlib.sha256(secret.encode()).hexdigest(), owner, space, '/'.join(parts), now, now + hours * 3600,
                         max_downloads, generate_password_hash(password) if password else None))
        return link_id, secret, now + hours * 3600

    def find_link(self, secret):
        """The live link for a secret, or None. A secret is never compared as text: only its hash is looked up."""
        row = self.db.execute('SELECT id, owner, space, path, expires, max_downloads, downloads, password_hash, revoked FROM links WHERE secret_hash=?',
                              (hashlib.sha256(str(secret).encode()).hexdigest(),)).fetchone()
        if not row or row[8] or row[4] < time.time() or (row[5] is not None and row[6] >= row[5]):
            return None
        return dict(id=row[0], owner=row[1], space=row[2], parts=[p for p in row[3].split('/') if p], expires=row[4], password_hash=row[7])

    def use_link(self, link_id):
        """Count one download if the limit allows it; False when the link has just run out."""
        with self.lock:
            cursor = self.db.execute('UPDATE links SET downloads = downloads + 1 WHERE id=? AND revoked=0 AND expires>? AND (max_downloads IS NULL OR downloads < max_downloads)', (link_id, time.time()))
            return cursor.rowcount == 1

    def my_links(self, owner, private=True):
        now = time.time()
        rows = self.db.execute('SELECT id, space, path, created, expires, max_downloads, downloads, password_hash IS NOT NULL, revoked FROM links WHERE owner=? AND (space=\'family\' OR ?) ORDER BY created DESC LIMIT 200', (owner, private)).fetchall()
        return [dict(id=r[0], space=r[1], path=r[2], name=r[2].rsplit('/', 1)[-1], created=r[3], expires=r[4], max_downloads=r[5], downloads=r[6],
                     protected=bool(r[7]), active=not r[8] and r[4] > now and (r[5] is None or r[6] < r[5])) for r in rows]

    def revoke(self, owner, link_id, admin, private=True):
        with self.lock:
            cursor = self.db.execute("UPDATE links SET revoked=1 WHERE id=? AND (owner=? OR ?) AND (space='family' OR ?)",
                                     (link_id, owner, admin, private or admin))
            return cursor.rowcount == 1

    def revoke_path(self, space, user, parts):
        """Withdraw every link to a deleted file or to anything inside a deleted folder."""
        path = '/'.join(parts)
        sql = "UPDATE links SET revoked=1 WHERE space=? AND (path=? OR substr(path,1,?)=?)"
        arguments = [space, path, len(path) + 1, path + '/']
        if space == 'mine':
            sql += ' AND owner=?'
            arguments.append(user)
        self.db.execute(sql, arguments)

    def purge_expired(self):
        self.db.execute('DELETE FROM links WHERE expires < ?', (time.time() - 30 * 86400,))
