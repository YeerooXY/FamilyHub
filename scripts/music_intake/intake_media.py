# Part of scripts/music-intake.py: media expiry, resolved audio, fetch and download.
# Runs inside that script's namespace (see the loader there), so names are shared.
class MediaExpired(IntakeError):
    pass


class MediaRetry(IntakeError):
    pass


def expired_media(error):
    return re.search(r"\b(?:401|403|410)\b", error) is not None


@contextlib.contextmanager
def media_turn(caller, background):
    acquire = getattr(CONTROL, "transfer", None)
    started, rounds = time.monotonic(), 0
    while True:
        current_background = is_background(background)
        rounds += 1
        if rounds == 2 or rounds % 50 == 0:
            # Diagnostics for slow first plays: a media turn that has to go round again.
            with YOUTUBE.condition:
                cooldown = max(0, YOUTUBE.until - time.monotonic())
            logging.getLogger(__name__).info("media turn %s round %d after %.0fs background=%s cooldown=%.0fs",
                                             caller, rounds, time.monotonic() - started,
                                             current_background, cooldown)
        with YOUTUBE.request(caller, current_background, media=True):
            reserve = getattr(CONTROL, "reserve_attempt", None)
            if reserve:
                reserve()
            with acquire() if acquire else contextlib.nullcontext():
                # A refusal can arrive while this job is waiting for a transfer slot.
                with YOUTUBE.condition:
                    cooling = is_background(background) and YOUTUBE.until > time.monotonic()
                if not cooling:
                    yield
                    return
            if reserve:
                raise MediaRetry()


def fresh_audio_cache(cached):
    return cached is not None and time.monotonic() - cached["created"] < RESOLVED_AUDIO_TTL


def usable_audio(data, vid, *, require_expiry=False):
    if (isinstance(data, dict) and data.get("id") == vid and data.get("vcodec") == "none"
            and isinstance(data.get("acodec"), str) and data["acodec"] not in ("", "none")
            and data.get("format_id")
            and isinstance(data.get("url"), str) and data["url"].startswith("https://")):
        try:
            url = urllib.parse.urlsplit(data["url"])
        except ValueError:
            return False
        if not url.netloc:
            return False
        expiry = urllib.parse.parse_qs(url.query, keep_blank_values=True).get("expire", [None])[0]
        if expiry is None:
            return not require_expiry
        return expiry.isdecimal() and len(expiry) <= 12 and int(expiry) > time.time() + 30
    return False


def resolved_audio(url, vid):
    with SEARCH_CACHE_LOCK:
        cached = SEARCH_CACHE.get(url)
        if not fresh_audio_cache(cached) or not cached["entries"]:
            return None
        data = cached["entries"][0]
    if usable_audio(data, vid):
        return data
    return None


def audio_command_base(fast=True):
    # visionOS formats stream at once; yt-dlp 2026.11 otherwise picks TV formats that wait out a 6 s ad.
    # YouTube sometimes refuses one visionOS download (403), so a retry uses the default clients.
    clients = ["--extractor-args", "youtube:player_client=visionos,default"] if fast else []
    return [tool("yt-dlp"), "--ignore-config", "--no-playlist", *clients, "-f", "bestaudio"]


def warm_metadata(vid):
    if not isinstance(vid, str) or not VID_RE.fullmatch(vid):
        return
    url = WATCH + vid
    try:
        with SEARCH_CACHE_LOCK:
            if fresh_audio_cache(SEARCH_CACHE.get(url)):
                return
        with YOUTUBE.condition:
            if not YOUTUBE.can_warm(vid, time.monotonic()):
                return
        rc, out, _ = youtube_run(audio_command_base() + ["--dump-single-json", "--", url], 120,
                                 "yt-dlp metadata", True, caller="search", background=True, warm_vid=vid)
        data = json.loads(out) if rc == 0 else None
        if not usable_audio(data, vid, require_expiry=True):
            raise IntakeError("unusable audio metadata")
        with SEARCH_CACHE_LOCK:
            cached = SEARCH_CACHE.get(url)
            if fresh_audio_cache(cached) or (cached and cached["busy"].locked()):
                return
            SEARCH_CACHE[url] = dict(created=time.monotonic(), entries=[data], depth=1, extra=None, busy=threading.Lock())
            SEARCH_CACHE.move_to_end(url)
            while len(SEARCH_CACHE) > SEARCH_CACHE_LIMIT:
                SEARCH_CACHE.popitem(last=False)
    except Exception as e:
        logging.getLogger(__name__).info("YouTube metadata warm-up failed: %s", type(e).__name__)


@contextlib.contextmanager
def media_info(tmp, metadata):
    # yt-dlp otherwise re-extracts webpage_url on a failed --load-info-json transfer.
    prepared = json.dumps({k: v for k, v in metadata.items() if k != "webpage_url"}).encode("utf-8")
    if len(prepared) > MAX_STDOUT:
        raise IntakeError("selected audio metadata exceeds size limit")
    fd, path = tempfile.mkstemp(prefix=".source-", suffix=".json", dir=tmp)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(prepared)
        yield path
    finally:
        os.unlink(path)


def cmd_fetch(args):
    vid = video_id(args.url)
    metadata = resolved_audio(WATCH + vid, vid)
    with RESOURCE_TRACK("fetch"):
        try:
            return fetch_audio(args, vid, metadata)
        except MediaExpired:
            return fetch_audio(args, vid, None, fast=False)


def fetch_audio(args, vid, meta, fast=True):
    ws = real_dir(args.workspace, "workspace")
    url = WATCH + vid  # canonical form drops playlist and tracking parameters
    tool("ffmpeg"), tool("ffprobe")
    # bestaudio only: without an audio-only format yt-dlp fails here; nothing substitutes a video download.
    base = audio_command_base(fast)
    stage = getattr(args, "stage", lambda _: None)
    err = ""
    if meta is None:
        stage("source_metadata_wait")
        rc, out, err = youtube_run(base + ["--dump-single-json", "--", url], 120, "yt-dlp metadata", True,
                                   on_start=lambda: stage("source_metadata_started"))
        try:
            meta = json.loads(out) if rc == 0 else None
        except ValueError:
            meta = None
    if not isinstance(meta, dict) or meta.get("id") != vid:
        raise IntakeError(f"yt-dlp could not read this video: {err or 'unexpected metadata'}")
    if meta.get("is_live") or meta.get("live_status") in ("is_live", "is_upcoming", "post_live"):
        raise IntakeError("live and upcoming streams are not accepted")
    if not (isnum(meta.get("duration")) and 0 < meta["duration"] <= MAX_SECONDS):
        raise IntakeError(f"video duration is unknown or longer than {MAX_SECONDS} s")
    stage("source_metadata_ready")
    source = {"kind": "youtube", "url": url, "id": vid, "title": clip(meta.get("title")),
              "channel": clip(meta.get("channel") or meta.get("uploader")), "lossy": True,
              "artist": clip(meta.get("artist")), "album": clip(meta.get("album")), "track_title": clip(meta.get("track")),
              "reported_format": {"format_id": clip(meta.get("format_id"), 40), "acodec": clip(meta.get("acodec"), 40),
                                  "abr": meta.get("abr") if isnum(meta.get("abr")) else None}}
    reserve = getattr(CONTROL, "reserve", None)
    source_limit = min(2 << 30, exact_download_size(meta) or (2 << 30))
    preview = getattr(args, "preview", None)
    needed = 2 * source_limit + (64 << 20) + (int(meta["duration"] * 32000) if preview else 0)
    while True:
        with contextlib.ExitStack() as cleanup:
            # Reserve only after provider admission. Release after the spool and render clean up.
            CONTROL.reserve_attempt = (lambda: cleanup.enter_context(reserve(needed))) if reserve else None
            try:
                if preview:
                    return progressive_fetch(args, meta, source, max_bytes=source_limit, scratch_limit=needed)
                return download_audio(ws, base, meta, source, source_limit, needed)
            except MediaRetry:
                logging.getLogger(__name__).info("fetch %s retried its media turn", vid)
            except BaseException:
                cleanup_preview = getattr(args, "cleanup_preview", None)
                if cleanup_preview:
                    with contextlib.suppress(OSError, IntakeError):
                        cleanup_preview()
                raise
            finally:
                CONTROL.reserve_attempt = None


def download_audio(ws, base, meta, source, max_bytes, scratch_limit):
    with scratch(ws) as tmp, scratch_guard(tmp, None, scratch_limit) as budget:
        dl = os.path.join(tmp, "dl")
        os.mkdir(dl)
        # --extract-audio with --audio-format best keeps the source codec; it changes the container at most.
        with media_info(tmp, meta) as info_path:
            rc, _, err = youtube_run(base + ["--no-overwrites", "--no-progress", "--match-filter", "!is_live",
                                     "--max-filesize", str(max_bytes), "--extract-audio", "--audio-format", "best",
                                     "--paths", dl, "--output", "source.%(ext)s", "--load-info-json", info_path],
                                     1800, "yt-dlp download", media=True)
            budget(force=True)
        if rc and expired_media(err):
            raise MediaExpired("selected audio URL expired")
        files = os.listdir(dl)
        if rc or len(files) != 1:
            raise IntakeError(f"yt-dlp download failed: {err or 'no single audio file was produced'}")
        src = os.path.join(dl, files[0])
        regular_file(src, "downloaded audio")
        audio = os.path.join(tmp, "audio." + extension(files[0]))
        os.rename(src, audio)
        os.rmdir(dl)
        sha = sha256_file(audio)
        return finish(ws, tmp, audio, sha, f"yt-{source['id']}-{sha[:12]}", source, None)
