# Part of scripts/music-intake.py: running commands, probing and tagging audio.
# Runs inside that script's namespace (see the loader there), so names are shared.
def run(args, timeout, what, want_stdout=False, cwd=None, progress=None, stderr_limit=600):
    """Return (returncode, stdout bytes, short stderr excerpt).

    Output uses bounded temporary files. Timeout/cancellation reaps the supervised process tree;
    By default only the last 600 stderr bytes are returned with URLs removed.
    Internal audio measurement can request the bounded complete diagnostic output.
    """
    executable = os.path.splitext(os.path.basename(args[0]))[0].lower()
    heavy = (executable in ("ffmpeg", "ffprobe")
             or "music_web.library.analysis" in args or "--extract-audio" in args)
    permit = audio_permit() if heavy else contextlib.nullcontext()
    with permit, tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        proc = None
        try:
            options = {}
            if "music_web.library.analysis" in args:
                options["env"] = dict(os.environ, OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1",
                                      MKL_NUM_THREADS="1", NUMBA_NUM_THREADS="1")
            proc = spawn(AUDIO_COMMAND(args) if heavy and AUDIO_COMMAND else args, stdin=subprocess.DEVNULL,
                         stdout=out if want_stdout else subprocess.DEVNULL, stderr=err, cwd=cwd, **options)
            deadline = time.monotonic() + timeout
            checked = 0
            while proc.poll() is None:
                cancel = getattr(CONTROL, "cancel", None)
                if (cancel and cancel.is_set()) or time.monotonic() > deadline:
                    raise IntakeError(f"{what} cancelled or timed out")
                if os.fstat(err.fileno()).st_size > 2 << 20 or os.fstat(out.fileno()).st_size > MAX_STDOUT:
                    raise IntakeError(f"{what} produced too much output")
                budget = getattr(CONTROL, "budget", None)
                if budget and time.monotonic() - checked > .25:
                    budget()
                    checked = time.monotonic()
                if progress:
                    progress()
                time.sleep(.05)
            rc = proc.returncode
        except OSError as e:
            raise IntakeError(f"{what} could not start ({type(e).__name__})")
        finally:
            if proc:
                stop_process(proc)
        if out.seek(0, os.SEEK_END) > MAX_STDOUT:
            raise IntakeError(f"{what} produced more output than expected")
        out.seek(0)
        err.seek(max(0, err.seek(0, os.SEEK_END) - stderr_limit))
        text = " ".join(err.read().decode("utf-8", "replace").split())
        # Upstream messages can quote signed stream URLs; keep them out of terminals and logs.
        return rc, out.read(), re.sub(r"https?://\S+", "[url]", text)


def probe(path, tags=False):
    rc, out, err = run([tool("ffprobe"), "-v", "error", *SAFE_INPUT, "-show_format", "-show_streams",
                        "-of", "json=string_validation=ignore", path], 60, "ffprobe", True)
    try:
        info = json.loads(out.decode("utf-8", "surrogateescape")) if rc == 0 else None
    except ValueError:
        info = None
    if not isinstance(info, dict):
        raise IntakeError(f"ffprobe cannot read this file as audio: {err or 'no details'}")
    streams = info.get("streams") or []
    audio = [s for s in streams if s.get("codec_type") == "audio"]
    if any(s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic") for s in streams):
        raise IntakeError("file contains a video stream; only audio files are accepted")
    if len(audio) != 1:
        raise IntakeError(f"expected exactly one audio stream, found {len(audio)}")
    a, fmt = audio[0], info.get("format") or {}
    try:
        result = {"codec": str(a["codec_name"]), "format": clip(fmt.get("format_name"), 80),
                  "sample_rate": int(a["sample_rate"]), "channels": int(a["channels"]),
                  "duration": float(fmt.get("duration") or a.get("duration") or 0),
                  "bit_rate": int(a.get("bit_rate") or fmt.get("bit_rate") or 0) or None}
    except (KeyError, TypeError, ValueError):
        raise IntakeError("ffprobe reported incomplete audio stream properties")
    if not (math.isfinite(result["duration"]) and result["duration"] > 0 and result["sample_rate"] > 0
            and result["channels"] > 0):
        raise IntakeError("audio stream has no usable duration, sample rate or channel count")
    if tags:  # container and stream tags, lower-cased; Ogg and Matroska keep theirs on the stream
        # Songs about 20 years old carry names in an old code page. ffprobe would put U+FFFD there and lose the letters, so
        # it passes the bytes on, and such a name reads as Latin-1, which music_web.library.text_repair turns into the right letters.
        def text(value):
            value = str(value)
            raw = value.encode("utf-8", "surrogateescape") if any("\udc80" <= c <= "\udcff" for c in value) else None
            return value if raw is None else raw.decode("latin-1")
        result["tags"] = {text(k).lower(): text(v) for src in (fmt, a) for k, v in (src.get("tags") or {}).items()}
    return result


def decode_check(path, glitch_tolerance_for=None):
    """Fully decode the audio. With glitch_tolerance_for (the probed duration) set, a few damaged frames are accepted
    when at least 98% of the timeline decodes; old MP3 rips often carry one bad frame that no listener hears."""
    tolerant = glitch_tolerance_for is not None and (os.environ.get("FAMILYHUB_TOLERATE_DECODE_GLITCHES") == "1"
                                                     or getattr(CONTROL, "tolerate_glitches", False))
    rc, out, err = run([tool("ffmpeg"), "-nostdin", "-v", "error", *([] if tolerant else ["-xerror"]), *SAFE_INPUT, "-i", path, "-map", "0:a:0",
                        "-progress", "pipe:1", "-nostats", "-f", "null", "-"], 900, "ffmpeg decode check", True)
    if tolerant and rc == 0:
        times = re.findall(rb"out_time_us=(\d+)", out)
        if times and int(times[-1]) / 1_000_000 >= 0.98 * glitch_tolerance_for:
            return int(times[-1]) / 1_000_000
    if rc or err:
        raise IntakeError(f"audio does not decode cleanly (corrupt or truncated): {err or f'exit {rc}'}")
    times = re.findall(rb"out_time_us=(\d+)", out)
    if not times:
        raise IntakeError("decoder did not report a completed audio timeline")
    return int(times[-1]) / 1_000_000


def packet_hash(path):
    """SHA-256 of the compressed audio packets, independent of container and tags."""
    rc, out, err = run([tool("ffmpeg"), "-nostdin", "-v", "error", *SAFE_INPUT, "-i", path, "-map", "0:a:0", "-c", "copy",
                        "-f", "hash", "-hash", "sha256", "-"], 900, "ffmpeg packet hash", True)
    if rc or not out.startswith(b"SHA256="):
        raise IntakeError(f"cannot hash the audio packets: {err or f'exit {rc}'}")
    return out.strip().decode()


def tag_copy(audio, out, tags):
    """Write audio to out with only these tags, copying the audio stream; refuse if the audio or a tag did not survive."""
    args = [tool("ffmpeg"), "-nostdin", "-v", "error", "-n", *SAFE_INPUT, "-i", audio, "-map", "0:a:0", "-map_metadata", "-1",
            "-map_chapters", "-1", "-c:a", "copy"]
    for k, v in tags.items():
        args += ["-metadata", f"{k}={v}"]
    rc, _, err = run(args + [out], 900, "ffmpeg tag copy")
    if rc:
        raise IntakeError(f"cannot copy the audio with tags into this container: {err or f'exit {rc}'}")
    got = probe(out, tags=True)["tags"]
    wrong = [k for k in ("title", "artist", "album", "track") if k in tags and got.get(k) != tags[k]]
    if wrong:
        raise IntakeError(f"this container cannot carry the tags ({', '.join(wrong)}); use a FLAC, MP3, M4A or Ogg item")
    if packet_hash(out) != packet_hash(audio):
        raise IntakeError("the audio changed while tags were written; nothing was published")
    decode_check(out, probe(out)["duration"])


# ---- manifest ----
