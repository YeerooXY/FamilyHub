# Part of scripts/music-intake.py: constants, error type, file and tool helpers.
# Runs inside that script's namespace (see the loader there), so names are shared.
IMPORT_DIR = "Local Imports"
WATCH = "https://www.youtube.com/watch?v="
YT_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}
EXTENSIONS = {"flac", "mp3", "m4a", "opus", "ogg", "oga", "wav", "aac", "webm", "mka", "wv", "aiff", "aif"}
MAX_SECONDS = 4 * 3600  # longer uploads are treated as archives or streams, not songs
# Buffer thresholds are in audio seconds. The finish allowance is in wall seconds.
PREVIEW_MIN_BUFFER_SECONDS = 12
PREVIEW_FINISH_GRACE_SECONDS = 2
PREVIEW_MIN_ELAPSED_SECONDS = 1  # a rate measured over less than a second is not trusted
PREVIEW_FULL_BUFFER_SECONDS = 45
MAX_STDOUT = 32 << 20
SEARCH_POOL = 30  # metadata-only results ranked before the requested limit is applied
KINDS = ["topic", "audio", "other", "video"]
TOPIC_RE = re.compile(r"\S\s*[-‐-―]\s*topic$")  # auto-generated "Artist - Topic" channels
AUDIO_MARK_RE = re.compile(r"official audio|audio only|album version|studio version|[(\[]\s*audio\s*[)\]]")
LYRIC_MARK_RE = re.compile(r"\blyrics?\b")
VIDEO_MARK_RE = re.compile(r"music[ -]video|official(?: (?:hd|4k|8k|remastered))* video|short film|director.s cut")
STORY_MARK_RE = re.compile(r"short film|director.s cut|behind the scenes|\b(?:interview|reaction|tutorial)\b|with (?:intro|dialogue|story)", re.I)
VARIANTS = (
    (r"\blive\b|\bconcert\b", r"\blive (?:at|from|in|performance)\b|[\[(]live\b|\bconcert\b"),
    (r"\bremix\b", r"\bremix\b"),
    (r"\bacoustic\b", r"\bacoustic\b"),
    (r"\bacapella\b|a cappella", r"\bacapella\b|a cappella"),
    (r"\bextended\b", r"\bextended (?:mix|version)\b"),
    (r"\bkaraoke\b", r"\bkaraoke\b"),
    (r"\binstrumental\b", r"\binstrumental\b"),
    (r"\bcover\b|\btribute\b", r"[\[(]cover\b|\bcover by\b|\b(?:piano|guitar|vocal) cover\b|\btribute to\b|\bmade popular by\b"),
    (r"\bsped up\b|\bslowed\b", r"\bsped up\b|\bslowed\b"),
)
COLLECTION_RE = re.compile(r"\b(?:full album|complete album|greatest hits|compilation)\b", re.I)
VID_RE = re.compile(r"[A-Za-z0-9_-]{11}")
ID_RE = re.compile(r"local-[0-9a-f]{16}|edit-[0-9a-f]{16}|yt-[A-Za-z0-9_-]{11}-[0-9a-f]{12}")
AUDIO_RE = re.compile(r"audio\.[a-z0-9]{1,5}")
SHA_RE = re.compile(r"[0-9a-f]{64}")
NUM_RE = re.compile(r"\d{1,6}(\.\d{1,6})?")
RESERVED = {"CON", "PRN", "AUX", "NUL"} | {f"{p}{n}" for p in ("COM", "LPT") for n in range(1, 10)}
CONTROL = threading.local()
RESOURCE_TRACK = lambda stage: contextlib.nullcontext()
RESOURCE_COMPUTE = lambda background: contextlib.nullcontext(True)
RESOURCE_CHANGED = lambda: None
BACKGROUND_COMMAND = None
AUDIO_COMMAND = None
RESOURCE_WAIT = lambda reason: contextlib.nullcontext()
SAFE_INPUT = ["-protocol_whitelist", "file,pipe", "-format_whitelist",
              "aac,aiff,flac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,mp3,ogg,wav,wv"]


class IntakeError(Exception):
    pass


# ---- paths and hashing ----
def is_link(path):
    return os.path.islink(path) or getattr(os.path, "isjunction", lambda p: False)(path)


def real_dir(path, what):
    path = os.path.abspath(path)
    if is_link(path) or not os.path.isdir(path):
        raise IntakeError(f"{what} must be an existing directory and not a link: {path}")
    return path


def regular_file(path, what):
    try:
        st = os.lstat(path)
    except OSError:
        raise IntakeError(f"{what} is missing: {path}")
    if is_link(path) or not stat.S_ISREG(st.st_mode):
        raise IntakeError(f"{what} must be a regular file and not a link: {path}")
    return st


def inside(child, parent):
    c, p = (os.path.normcase(os.path.realpath(x)) for x in (child, parent))
    try:
        return os.path.commonpath([c, p]) == p
    except ValueError:  # different drives
        return False


def extension(name):
    ext = os.path.splitext(name)[1][1:].lower()
    if ext not in EXTENSIONS:
        raise IntakeError(f"unsupported audio file extension {ext!r}; expected one of {', '.join(sorted(EXTENSIONS))}")
    return ext


def copy_hash(src, out=None):
    h = hashlib.sha256()
    for chunk in iter(lambda: src.read(1 << 20), b""):
        h.update(chunk)
        if out:
            out.write(chunk)
    return h.hexdigest()


def sha256_file(path):
    with open(path, "rb") as fh:
        return copy_hash(fh)


def clip(value, n=300):
    return None if value is None else str(value)[:n]


def isnum(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


# ---- subprocesses: argument lists only, timeout, bounded captured output ----
def tool(name):
    path = shutil.which(name)
    if not path:
        raise IntakeError(f"{name} was not found on PATH")
    return path
