# Part of scripts/music-intake.py: process control, progressive fetch and HLS preview.
# Runs inside that script's namespace (see the loader there), so names are shared.
def stop_process(proc):
    """Terminate only this supervised process tree, then reap its leader."""
    if os.name == "nt" and getattr(proc, "music_job", None):
        import ctypes
        ctypes.windll.kernel32.TerminateJobObject(proc.music_job, 1)
    elif os.name != "nt":
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)
    if proc.poll() is None:
        if os.name == "nt":
            if not getattr(proc, "music_job", None):
                proc.kill()
    proc.wait(timeout=15)
    if os.name == "nt" and getattr(proc, "music_job", None):
        import ctypes
        ctypes.windll.kernel32.CloseHandle(proc.music_job)
        proc.music_job = None


@contextlib.contextmanager
def audio_permit():
    priority = getattr(CONTROL, "priority", None) or getattr(CONTROL, "background", False)
    with RESOURCE_COMPUTE(priority) as granted:
        if not granted:
            raise IntakeError("Audio processing requires a CPU slot")
        yield


def spawn(args, **kw):
    # Work no listener is waiting on yields the CPU: niceness 10 on Linux.
    if is_background():
        if BACKGROUND_COMMAND:
            args = BACKGROUND_COMMAND(args)
        elif os.name != "nt" and shutil.which("nice"):
            args = ["nice", "-n", "10", *args]
    proc = subprocess.Popen(args, start_new_session=os.name != "nt",
                            creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | 4) if os.name == "nt" else 0, **kw)
    if os.name == "nt":
        # A job object owns encoder/downloader descendants; taskkill cannot open sandbox children.
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.windll.kernel32
        kernel.CreateJobObjectW.restype = wintypes.HANDLE
        kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        kernel.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.CreateJobObjectW(None, None)
        if not handle or not kernel.AssignProcessToJobObject(handle, int(proc._handle)):
            proc.kill()
            proc.wait()
            if handle:
                kernel.CloseHandle(handle)
            raise IntakeError("cannot supervise process tree")
        proc.music_job = handle
        # CREATE_SUSPENDED closes the race where the venv launcher spawns before job assignment.
        class ThreadEntry(ctypes.Structure):
            _fields_ = [(name, wintypes.DWORD) for name in (
                "size", "usage", "thread_id", "process_id", "priority", "delta", "flags")]
        kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
        kernel.OpenThread.restype = wintypes.HANDLE
        kernel.ResumeThread.argtypes = [wintypes.HANDLE]
        snapshot = kernel.CreateToolhelp32Snapshot(4, 0)
        entry = ThreadEntry()
        entry.size = ctypes.sizeof(entry)
        resumed = False
        try:
            more = kernel.Thread32First(wintypes.HANDLE(snapshot), ctypes.byref(entry))
            while more:
                if entry.process_id == proc.pid:
                    thread = kernel.OpenThread(2, False, entry.thread_id)
                    if thread:
                        resumed = kernel.ResumeThread(thread) != 0xFFFFFFFF
                        kernel.CloseHandle(thread)
                    break
                more = kernel.Thread32Next(wintypes.HANDLE(snapshot), ctypes.byref(entry))
        finally:
            kernel.CloseHandle(snapshot)
        if not resumed:
            stop_process(proc)
            raise IntakeError("cannot resume supervised process")
    return proc


def hls_command(audio, root):
    return [tool("ffmpeg"), "-nostdin", "-v", "error", *SAFE_INPUT,
            "-i", audio, "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "128k",
            "-f", "hls", "-hls_time", "2", "-hls_playlist_type", "event",
            "-hls_flags", "temp_file", "-hls_segment_type", "fmp4",
            "-hls_fmp4_init_filename", "init.mp4", "-hls_segment_filename",
            "seg%05d.m4s", "index.m3u8"]


def pump_preview(command, *args, **kwargs):
    # Each attempt owns these newly created paths; a refusal leaves a partial spool.
    spool = args[0] if args else kwargs["spool"]
    root = args[1] if len(args) > 1 else kwargs["root"]
    stage = kwargs.get("stage", lambda _: None)
    while True:
        background = is_background()
        retry_paths = not os.path.lexists(root) and not os.path.lexists(spool)
        stage("source_transfer_wait")
        with media_turn("fetch", background):
            stage("source_transfer_admitted")
            try:
                result = _pump_preview(command, *args, **kwargs)
            except IntakeError as error:
                refused = YOUTUBE.result("fetch", 1, str(error), media=True)
                expired = expired_media(str(error))
                if not retry_paths or not (expired or (is_background() and refused)):
                    raise
                # The pump has stopped its processes before these owned paths are removed.
                root_path = os.path.abspath(root)
                if os.path.realpath(root) != root_path or os.path.dirname(root_path) == root_path:
                    raise
                if expired and os.path.exists(os.path.join(root_path, "index.m3u8")):
                    raise
                if os.path.isdir(root_path):
                    shutil.rmtree(root_path)
                if os.path.exists(spool):
                    os.unlink(spool)
                if expired:
                    raise MediaExpired("selected audio URL expired") from error
                if getattr(CONTROL, "reserve_attempt", None):
                    raise MediaRetry() from error
            else:
                YOUTUBE.result("fetch", 0, "", media=True)
                return result


def _pump_preview(command, spool, root, cancel, notify=lambda: None, budget=lambda: None,
                 max_bytes=2 << 30, timeout=1800, idle=45, progress=lambda **fields: None, total_bytes=None,
                 stage=lambda _: None):
    """One source, exact spool and a detachable bounded encoder branch; no browser owns the pipe."""
    os.mkdir(root, 0o700)
    started = last = time.monotonic()
    chunks, encoded = queue.Queue(8), queue.Queue(8)
    stopped = threading.Event()
    errors = []
    procs, threads = [], []
    permit = contextlib.ExitStack()
    source_error = tempfile.TemporaryFile()
    digest, size, preview_ok = hashlib.sha256(), 0, False
    first_byte_at = None
    def read_source():
        nonlocal first_byte_at
        try:
            while not stopped.is_set():
                data = os.read(source.stdout.fileno(), 65536)
                if data and first_byte_at is None:
                    first_byte_at = time.monotonic()
                while not stopped.is_set():
                    try:
                        chunks.put(data, timeout=.1)
                        break
                    except queue.Full:
                        pass
                if not data:
                    break
        except (OSError, ValueError) as e:
            errors.append(e)
    def write_encoder():
        try:
            while not stopped.is_set():
                try:
                    data = encoded.get(timeout=.1)
                except queue.Empty:
                    continue
                if data is None:
                    break
                encoder.stdin.write(data)
                encoder.stdin.flush()
        except (OSError, ValueError):
            pass
        finally:
            with contextlib.suppress(OSError):
                encoder.stdin.close()
    try:
        permit.enter_context(audio_permit())
        stage("source_encoder_admitted")
        source = spawn(command, stdout=subprocess.PIPE, stderr=source_error, stdin=subprocess.DEVNULL)
        procs.append(source)
        stage("source_process_started")
        encoder_command = hls_command("pipe:0", root)
        encoder = spawn(AUDIO_COMMAND(encoder_command) if AUDIO_COMMAND else encoder_command, cwd=root, stdin=subprocess.PIPE,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        procs.append(encoder)
        for fn in (read_source, write_encoder):
            thread = threading.Thread(target=fn, daemon=True)
            threads.append(thread)
            thread.start()
        attached = True
        with open(spool, "xb") as out:
            while True:
                now = time.monotonic()
                if cancel.is_set() or now - started > timeout or now - last > idle:
                    raise IntakeError("acquisition cancelled or timed out")
                budget()
                notify()
                if errors:
                    raise IntakeError("source pipe failed")
                try:
                    data = chunks.get(timeout=.1)
                except queue.Empty:
                    continue
                if not data:
                    break
                last = now
                size += len(data)
                if size > max_bytes:
                    raise IntakeError("source exceeds byte limit")
                out.write(data)
                out.flush()
                digest.update(data)
                if total_bytes is not None and size > total_bytes:
                    total_bytes = None
                progress(download_bytes=size, download_total_bytes=total_bytes,
                         preview_first_byte_at=first_byte_at)
                if attached:
                    try:
                        encoded.put(data, timeout=.5)
                    except queue.Full:
                        # A stalled/non-sequential decoder must not block the exact original.
                        attached = False
                        stop_process(encoder)
            out.flush()
            os.fsync(out.fileno())
        remaining = max(.1, timeout - (time.monotonic() - started))
        if source.wait(timeout=min(30, remaining)) or not size:
            source_error.seek(max(0, source_error.seek(0, os.SEEK_END) - 600))
            error = re.sub(r"https?://\S+", "[url]", source_error.read().decode("utf-8", "replace"))
            raise IntakeError(f"source acquisition failed: {error}")
        progress(download_bytes=size, download_total_bytes=size)
        if attached:
            while encoder.poll() is None:
                if cancel.is_set() or time.monotonic() - started > timeout:
                    raise IntakeError("preview cancelled or timed out")
                try:
                    encoded.put(None, timeout=.1)
                    break
                except queue.Full:
                    pass
            while encoder.poll() is None:
                budget()
                notify()
                if cancel.wait(.1) or time.monotonic() - started > timeout:
                    raise IntakeError("preview cancelled or timed out")
            preview_ok = encoder.returncode == 0
        notify()
        return {"sha256": digest.hexdigest(), "bytes": size, "preview_complete": preview_ok}
    finally:
        stopped.set()
        try:
            for proc in procs:
                stop_process(proc)
        finally:
            permit.close()
        source_error.close()
        for thread in threads:
            thread.join(timeout=5)
        for proc in procs:
            if proc.stdout:
                proc.stdout.close()
            if proc.stdin and not proc.stdin.closed:
                proc.stdin.close()


def exact_download_size(metadata):
    size = metadata.get("filesize")
    if (type(size) is int and size > 0 and metadata.get("protocol") in ("http", "https")
            and not metadata.get("requested_formats") and not metadata.get("fragments")):
        return size
    return None


@contextlib.contextmanager
def scratch_guard(tmp, preview, cap, check=None):
    old = getattr(CONTROL, "budget", None)
    checked = float("-inf")

    def budget(force=False):
        nonlocal checked
        if check or old:
            (check or old)()
        now = time.monotonic()
        if cap and (force or now - checked >= .5):
            checked = now
            used = 0
            for path in (tmp, preview):
                if path:
                    for root, dirs, files in os.walk(path):
                        for name in files:
                            # HLS files can be replaced between the listing and stat.
                            with contextlib.suppress(FileNotFoundError):
                                used += os.path.getsize(os.path.join(root, name))
            if used > cap:
                raise IntakeError("scratch capacity exceeded")

    CONTROL.budget = budget
    try:
        yield budget
    finally:
        CONTROL.budget = old


def progressive_preview_ready(buffered_seconds, elapsed, duration, *, complete=False):
    if complete:
        return True
    if duration < 20 or elapsed < PREVIEW_MIN_ELAPSED_SECONDS or buffered_seconds < PREVIEW_MIN_BUFFER_SECONDS:
        return False
    rate = buffered_seconds / elapsed
    remaining = max(0, duration - buffered_seconds)
    return (buffered_seconds >= PREVIEW_FULL_BUFFER_SECONDS
            or remaining / max(rate, 0.01) <= buffered_seconds + PREVIEW_FINISH_GRACE_SECONDS)


def progressive_fetch(args, metadata, source, max_bytes=2 << 30, scratch_limit=0):
    ws = real_dir(args.workspace, "workspace")
    cancel = args.cancel
    with scratch(ws) as tmp, scratch_guard(tmp, args.preview, scratch_limit, args.budget) as budget:
        spool = os.path.join(tmp, "original.spool")
        fmt = metadata.get("format_id")
        if not isinstance(fmt, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", fmt):
            raise IntakeError("no unambiguous selected audio format")
        command = [tool("yt-dlp"), "--ignore-config", "--no-playlist", "--no-progress", "--downloader", "native",
                   "--socket-timeout", "30", "--retries", "2", "--fragment-retries", "2", "-f", fmt,
                   "-o", "-"]
        progress = getattr(args, "progress", lambda **fields: None)
        progress(preview_duration=metadata["duration"], preview_first_byte_at=None, preview_complete=False)
        with media_info(tmp, metadata) as info_path, RESOURCE_TRACK("preview"):
            # Reuse extraction, including signed URLs, only during this acquisition.
            result = pump_preview(command + ["--load-info-json", info_path], spool,
                                  args.preview, cancel, args.notify, budget,
                                  progress=progress,
                                  max_bytes=max_bytes,
                                  total_bytes=exact_download_size(metadata),
                                  stage=getattr(args, "stage", lambda _: None))
        if cancel.is_set():
            raise IntakeError("cancelled")
        info = probe(spool)
        if abs(info["duration"] - metadata["duration"]) > max(2, metadata["duration"] * .02):
            raise IntakeError("source duration does not match extraction metadata")
        ext = {"opus": "opus", "aac": "m4a", "mp3": "mp3", "vorbis": "ogg", "flac": "flac"}.get(info["codec"])
        if not ext:
            raise IntakeError("selected codec has no packet-preserving import container")
        audio = os.path.join(tmp, "audio." + ext)
        rc, _, _ = run([tool("ffmpeg"), "-nostdin", "-v", "error", *SAFE_INPUT, "-i", spool,
                        "-map", "0:a:0", "-c:a", "copy", audio], 900, "original remux")
        if rc or packet_hash(spool) != packet_hash(audio):
            raise IntakeError("original packets changed during remux")
        source["original_sha256"], source["original_bytes"] = result["sha256"], result["bytes"]
        preview_complete = result["preview_complete"]
        if not preview_complete:
            # Complete-file fallback uses the same acquisition and selected quality.
            if any(re.fullmatch(r"seg\d{5}\.m4s", n) for n in os.listdir(args.preview)):
                # Already published segments are immutable, including after an encoder failure.
                args.preview_failed()
            else:
                shutil.rmtree(real_dir(args.preview, "preview"))
                os.mkdir(args.preview, 0o700)
                rc, _, _ = run(hls_command(audio, args.preview), 900, "complete preview", cwd=args.preview)
                if rc:
                    args.preview_failed()
                preview_complete = rc == 0
        progress(preview_complete=preview_complete)
        args.notify()
        budget(force=True)
        sha = sha256_file(audio)
        return finish(ws, tmp, audio, sha, f"yt-{source['id']}-{sha[:12]}", source, None,
                      source_duration=metadata["duration"])


def cmd_preview(args):
    with RESOURCE_TRACK("preview"):
        return preview_audio(args)


def preview_audio(args):
    """Encode validated local audio, publishing complete HLS segments while encoding continues."""
    item, manifest, audio = load_item(args.item)
    root = os.path.abspath(args.output)
    if os.path.lexists(root):
        raise IntakeError("preview destination already exists")
    os.mkdir(root, 0o700)
    try:
        rc, _, err = run(hls_command(audio, root),
                         900, "HLS preview", cwd=root, progress=getattr(args, "notify", None))
        if rc:
            raise IntakeError(f"HLS preview failed: {err or f'exit {rc}'}")
        regular_file(os.path.join(root, "index.m3u8"), "preview playlist")
        return {"assets": sorted(n for n in os.listdir(root) if re.fullmatch(r"(?:index\.m3u8|init\.mp4|seg\d{5}\.m4s)", n))}
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)
        raise
