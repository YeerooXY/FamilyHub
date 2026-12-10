# Part of scripts/music-intake.py: YouTube ids, ranking, request gate and search.
# Runs inside that script's namespace (see the loader there), so names are shared.
def video_id(url):
    vid = None
    try:
        u = urllib.parse.urlsplit(url)
        host = (u.hostname or "").lower()
        if u.scheme == "https" and u.username is None and u.password is None and u.port is None:
            if host == "youtu.be":
                vid = u.path[1:]
            elif host in YT_HOSTS and u.path == "/watch":
                vid = (urllib.parse.parse_qs(u.query).get("v") or [""])[0]
    except ValueError:
        pass
    if not vid or not VID_RE.fullmatch(vid):
        raise IntakeError(f"expected one video URL such as {WATCH}VIDEO_ID or https://youtu.be/VIDEO_ID")
    return vid


def kind(entry):
    """Rank class from metadata alone: topic, audio, other, video. A heuristic, not proof of identity or quality."""
    channel = " ".join(str(entry.get("channel") or entry.get("uploader") or "").casefold().split())
    title = " ".join(str(entry.get("title") or "").casefold().split())
    if TOPIC_RE.search(channel) or str(entry.get("description") or "").casefold().startswith("provided to youtube by "):
        return "topic"
    if VIDEO_MARK_RE.search(title):
        return "video"
    return "audio" if AUDIO_MARK_RE.search(title) or LYRIC_MARK_RE.search(title) else "other"


def listening_rank(entry, query, artist_terms=()):
    """Prefer listening editions; labels are evidence, never a guarantee of clean audio."""
    title = str(entry.get("title") or "").casefold()
    query = query.casefold()
    duration = entry.get("duration")
    collection = bool(COLLECTION_RE.search(title)) or (isnum(duration) and duration >= 15 * 60)
    requested_collection = bool(COLLECTION_RE.search(query))
    unwanted_version = any(re.search(label, title) and not re.search(requested, query)
                          for requested, label in VARIANTS)
    story = bool(STORY_MARK_RE.search(title)) and not STORY_MARK_RE.search(query)
    category = kind(entry)
    if artist_terms and category == "topic":
        channel = re.sub(r"\s*[-\u2010-\u2015]\s*topic$", "", str(entry.get("channel") or entry.get("uploader") or ""), flags=re.I)
        channel_words = re.findall(r"\w+", channel.casefold())
        shared = min(len(channel_words), len(artist_terms))
        unwanted_version |= shared < min(2, len(artist_terms)) or channel_words[:shared] != list(artist_terms[:shared])
    # Lyric uploads can be useful fallbacks, after studio/official audio.
    lyric_fallback = category == "audio" and not AUDIO_MARK_RE.search(title)
    return (bool(collection and not requested_collection), unwanted_version, bool(story),
            KINDS.index(category), lyric_fallback)


def listening_query(query):
    explicit = re.search(r"\b(?:video|film|live|concert|remix|acoustic|karaoke|instrumental|cover|lyrics?)\b", query, re.I)
    if explicit or AUDIO_MARK_RE.search(query.casefold()) or COLLECTION_RE.search(query):
        return query
    return query + " official audio"


class YouTubeGate:
    """Process-wide request queue; foreground waiters precede background work."""
    def __init__(self):
        self.condition = threading.Condition()
        self.active = False
        self.listener_active = False
        self.users = 0
        self.last = float('-inf')
        self.spacing = 1.0
        self.until = self.backoff = 0
        self.holders = {}
        self.counts = collections.Counter()
        self.warm_attempts = collections.deque()
        self.refusals = collections.Counter()
        self.reported = time.monotonic()

    def can_warm(self, vid, now):
        while self.warm_attempts and self.warm_attempts[0][0] <= now - 600:
            self.warm_attempts.popleft()
        return (self.until <= now and not self.listener_active and len(self.warm_attempts) < 20
                and not any(source == vid and started > now - 300 for started, source in self.warm_attempts))

    @contextlib.contextmanager
    def request(self, caller, background=False, media=False, warm_vid=None):
        with self.condition:
            self.users += not background
            asked, said = time.monotonic(), False
            try:
                while True:
                    cancel = getattr(CONTROL, "cancel", None)
                    if cancel and cancel.is_set():
                        raise IntakeError("YouTube request cancelled")
                    budget = getattr(CONTROL, "budget", None)
                    if budget:
                        budget()
                    if caller == "fetch":
                        current_background = is_background(background)
                        self.users += int(background) - int(current_background)
                        background = current_background
                    now = time.monotonic()
                    if warm_vid is not None and not self.can_warm(warm_vid, now):
                        raise YouTubeDeferred("Metadata warm-up skipped")
                    delay = max(self.last + self.spacing - now if not media else 0,
                                self.until - now if background else 0)
                    defer = getattr(CONTROL, "defer_youtube", None)
                    if defer and background:
                        defer(self.until > now)
                    listener = caller == "fetch" and not background
                    available = not self.listener_active if listener else not self.active and not self.listener_active and not (background and self.users)
                    if (media or available) and delay <= 0:
                        break
                    reason = "YouTube cooldown" if background and self.until > now else "YouTube pacing"
                    if not said and now - asked >= 3:
                        said = True
                        logging.getLogger(__name__).info("YouTube gate wait %s background=%s %.0fs: %s holders=%s delay=%.1fs",
                                                         caller, background, now - asked, reason, sorted(self.holders.values()), max(delay, 0))
                    with RESOURCE_WAIT(reason):
                        self.condition.wait(.2)
                if not media:
                    if listener:
                        self.listener_active = True
                    else:
                        self.active = True
                    self.last = now
                    self.holders[id(threading.current_thread())] = f"{caller}{'-bg' if background else ''}"
                if warm_vid is not None:
                    self.warm_attempts.append((now, warm_vid))
                self.counts["warm" if warm_vid is not None else caller] += 1
            finally:
                self.users -= not background
        try:
            yield
        finally:
            with self.condition:
                now = time.monotonic()
                if now - self.reported >= 600:
                    logging.getLogger(__name__).info(
                        "youtube requests last 10 min: %s; refused %s (%s)",
                        ", ".join(f"{key} {self.counts[key]}" for key in ("search", "matching", "quality", "fetch", "warm")),
                        sum(self.refusals.values()), dict(self.refusals))
                    self.counts.clear()
                    self.refusals.clear()
                    self.reported = now
                self.holders.pop(id(threading.current_thread()), None)
                if not media:
                    if listener:
                        self.listener_active = False
                    else:
                        self.active = False
                self.condition.notify_all()

    def result(self, caller, rc, error, media=False):
        refused = rc and re.search(r"\b(?:403|429)\b|too many requests|rate.?limit|forbidden", error, re.I)
        # A refused media URL concerns that one song: its fetch asks again for a new URL, so no cooldown for everyone.
        if refused and media and expired_media(error) and not re.search(r"\b429\b|too many requests|rate.?limit", error, re.I):
            refused = None
        with self.condition:
            if refused:
                self.refusals[caller] += 1
                self.backoff = min(1800, self.backoff * 2 or 300)
                self.until = time.monotonic() + self.backoff
            elif not rc and (not media or time.monotonic() >= self.until):
                self.until = self.backoff = 0
            self.condition.notify_all()
        RESOURCE_CHANGED()
        return bool(refused)


YOUTUBE = YouTubeGate()
SEARCH_CACHE = collections.OrderedDict()
SEARCH_CACHE_LOCK = threading.Lock()
SEARCH_CACHE_TTL = 6 * 3600
SEARCH_CACHE_LIMIT = 200
RESOLVED_AUDIO_TTL = 300


class YouTubeDeferred(IntakeError):
    pass


def is_background(default=False):
    priority = getattr(CONTROL, "priority", None)
    return bool(priority()) if callable(priority) else bool(getattr(CONTROL, "background", default))


def youtube_run(command, timeout, what, want_stdout=False, caller="fetch", background=None, media=False, on_start=None,
                warm_vid=None):
    live_background = background is None
    if live_background:
        background = is_background()
    # Background refusals are retried after cooldown, never persisted as failed matches.
    while True:
        if live_background:
            background = is_background()
        turn = media_turn(caller, background) if media else YOUTUBE.request(caller, background, warm_vid=warm_vid)
        with turn:
            if on_start:
                on_start()
            result = run(command, timeout, what, want_stdout)
            refused = YOUTUBE.result(caller, result[0], result[2], media)
        if (is_background() if live_background else background) and refused:
            if media:
                if expired_media(result[2]):
                    return result
                raise MediaRetry()
            if caller == "fetch":
                continue
            raise YouTubeDeferred("YouTube cooldown")
        return result


def search_entries(query, offset, caller, background, main_only=False):
    if background:
        with YOUTUBE.condition:
            while YOUTUBE.until > time.monotonic():
                cancel = getattr(CONTROL, "cancel", None)
                if cancel and cancel.is_set():
                    raise IntakeError("search cancelled")
                budget = getattr(CONTROL, "budget", None)
                if budget:
                    budget()
                with RESOURCE_WAIT("YouTube cooldown"):
                    YOUTUBE.condition.wait(.2)
    direct = WATCH + video_id(query) if query.startswith("https://") else None
    query = direct or query
    key = query if direct else " ".join(query.casefold().split())
    # Reserve a query without holding the cache lock during pacing or network work.
    while True:
        with SEARCH_CACHE_LOCK:
            now = time.monotonic()
            for old in list(SEARCH_CACHE):
                if now - SEARCH_CACHE[old]["created"] >= SEARCH_CACHE_TTL:
                    del SEARCH_CACHE[old]
            cached = SEARCH_CACHE.get(key)
            if cached is None:
                cached = dict(created=now, entries=[], depth=0, extra=None, busy=threading.Lock())
                SEARCH_CACHE[key] = cached
            SEARCH_CACHE.move_to_end(key)
            while len(SEARCH_CACHE) > SEARCH_CACHE_LIMIT:
                SEARCH_CACHE.popitem(last=False)
        with RESOURCE_WAIT("same query"):
            if cached["busy"].acquire(timeout=.1):
                break
        cancel = getattr(CONTROL, "cancel", None)
        if cancel and cancel.is_set():
            raise IntakeError("search cancelled")
    try:
        depth = offset + SEARCH_POOL
        if cached["depth"] < depth:
            rc, out, err = youtube_run([tool("yt-dlp"), "--ignore-config", "--flat-playlist", "--dump-single-json",
                *(["--no-playlist", "-f", "bestaudio/best*", "--", direct] if direct else [f"ytsearch{depth}:{query}"])], 120, "yt-dlp search", True, caller, background)
            try:
                data = json.loads(out) if rc == 0 else None
                entries = [data] if direct and isinstance(data, dict) else (data.get("entries") or [] if isinstance(data, dict) else None)
            except (ValueError, AttributeError):
                entries = None
            if not isinstance(entries, list):
                raise IntakeError(f"yt-dlp search failed: {err or f'exit {rc}'}")
            # Keep previously served provider positions stable when extending the pool.
            cached["entries"].extend(entries[len(cached["entries"]):])
            cached["depth"] = depth
        entries = list(cached["entries"][offset:depth])
        if not direct and not offset and listening_query(query) != query and sum(kind(e) == "topic" for e in entries if isinstance(e, dict)) < 3:
            if cached["extra"] is None and main_only:
                return entries, False
            if cached["extra"] is None:
                try:
                    rc, out, _ = youtube_run([tool("yt-dlp"), "--ignore-config", "--flat-playlist", "--dump-single-json",
                        f'ytsearch15:{query} "Provided to YouTube"'], 45, "art track search", True, caller, background)
                    extra = json.loads(out).get("entries", []) if rc == 0 else []
                    cached["extra"] = extra[:15] if isinstance(extra, list) else []
                except YouTubeDeferred:
                    raise
                except (IntakeError, ValueError, AttributeError):
                    cancel = getattr(CONTROL, "cancel", None)
                    if cancel and cancel.is_set():
                        raise IntakeError("search cancelled")
            entries.extend(cached["extra"] or [])
        return entries, True
    finally:
        cached["busy"].release()


def cmd_search(args):
    with RESOURCE_TRACK("search"):
        return _search(args)


def _search(args):
    query = args.query.strip()
    if not query or len(query) > 200 or any(ord(c) < 32 for c in query):
        raise IntakeError("search query must be 1 to 200 printable characters")
    if not 1 <= args.limit <= SEARCH_POOL:
        raise IntakeError(f"--limit must be between 1 and {SEARCH_POOL}")
    offset = getattr(args, "offset", 0)
    if type(offset) is not int or not 0 <= offset <= 3000:
        raise IntakeError("invalid search offset")
    caller = getattr(args, "youtube_caller", "search")
    background = getattr(args, "youtube_background", caller != "search")
    while True:
        try:
            entries, complete = search_entries(query, offset, caller, background, getattr(args, "main_only", False))
            break
        except YouTubeDeferred:
            continue
    positions, found = {}, []
    for e in entries:
        if not isinstance(e, dict) or not VID_RE.fullmatch(str(e.get("id") or "")):
            continue
        if e["id"] in positions:
            index = positions[e["id"]]
            merged = {**e, **{k:v for k,v in found[index][0].items() if v is not None}}
            found[index] = (merged, kind(merged))
        else:
            positions[e["id"]] = len(found)
            found.append((e, kind(e)))
    query_words = re.findall(r"\w+", query.casefold())
    artist_terms = ()
    for entry, _ in found:
        channel = str(entry.get("channel") or entry.get("uploader") or "")
        channel = re.sub(r"\s*[-\u2010-\u2015]\s*topic$", "", channel, flags=re.I)
        words = re.findall(r"\w+", channel.casefold())
        from difflib import SequenceMatcher
        prefix = query_words[:len(words)]
        close_artist = len(words) >= 2 and len(prefix) == len(words) and prefix[:-1] == words[:-1] and SequenceMatcher(None, prefix[-1], words[-1]).ratio() >= .85
        if words and (prefix == words or close_artist) and len(words) > len(artist_terms):
            artist_terms = tuple(words)
    terms = set(query_words[len(artist_terms):]) - {"official", "audio", "video", "provided", "youtube", "by", "the", "to", "be", "and", "me", "feat", "ft"}
    def rank(pair):
        title_words = set(re.findall(r"\w+", str(pair[0].get("title") or "").casefold()))
        weak_title_match = bool(terms) and len(terms & title_words) < min(2, len(terms))
        return (weak_title_match, *listening_rank(pair[0], query, artist_terms))
    found.sort(key=rank)  # Stable provider order within a tier.
    return {"query": query, "complete": complete, "results": [
        {"id": e["id"], "url": WATCH + e["id"], "title": clip(e.get("title")),
         "channel": clip(e.get("channel") or e.get("uploader")), "duration": e.get("duration"), "kind": k}
        for e, k in found[:args.limit]]}
