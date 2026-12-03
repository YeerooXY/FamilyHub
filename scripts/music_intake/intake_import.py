# Part of scripts/music-intake.py: stage, trim and import.
# Runs inside that script's namespace (see the loader there), so names are shared.
def cmd_stage(args):
    ws = real_dir(args.workspace, "workspace")
    path = os.path.abspath(args.file)
    ext = extension(path)
    regular_file(path, "source")  # before open(): opening a FIFO would block
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0))
    with os.fdopen(fd, "rb") as src:
        if not stat.S_ISREG(os.fstat(src.fileno()).st_mode):
            raise IntakeError(f"source must be a regular file: {path}")
        tool("ffmpeg"), tool("ffprobe")
        with scratch(ws) as tmp:
            audio = os.path.join(tmp, "audio." + ext)
            with open(audio, "xb") as out:
                sha = copy_hash(src, out)
            # lossy is unknown for local files: a lossless codec does not prove a lossless origin.
            source = {"kind": "local", "original_name": clip(os.path.basename(path)), "lossy": None}
            return finish(ws, tmp, audio, sha, f"local-{sha[:16]}", source, None)


def parse_keep(specs, duration):
    keep, last = [], 0.0
    if len(specs) > 50:
        raise IntakeError("at most 50 --keep intervals")
    for spec in specs:
        a, sep, b = spec.partition(":")
        if not (sep and NUM_RE.fullmatch(a) and NUM_RE.fullmatch(b)):
            raise IntakeError(f"--keep {spec!r}: expected START:END in seconds, for example 12.5:201")
        s, e = float(a), float(b)
        if not last <= s < e <= duration + 0.001:
            raise IntakeError(f"--keep {spec!r}: intervals must be ordered, nonoverlapping, longer than zero "
                              f"and within 0 to {duration} s")
        keep.append([s, e])
        last = e
    if len(keep) == 1 and keep[0][0] == 0 and keep[0][1] >= duration - 0.001:
        raise IntakeError("--keep covers the whole file; nothing would be removed")
    return keep


def cmd_trim(args):
    d, m, audio = load_item(args.item)
    keep = parse_keep(args.keep, m["audio"]["duration"])
    ws = os.path.dirname(d)
    canon = ",".join(f"{s:.6f}-{e:.6f}" for s, e in keep)
    item_id = "edit-" + hashlib.sha256(f"{m['audio']['sha256']}|{canon}".encode()).hexdigest()[:16]
    found = existing_item(ws, item_id)
    if found:
        return found
    ffmpeg = tool("ffmpeg")
    # The first asetpts makes times count from the start of the audio even when the container starts at a nonzero time.
    graph = ";".join(f"[0:a:0]asetpts=PTS-STARTPTS,atrim=start={s:.6f}:end={e:.6f},asetpts=PTS-STARTPTS[a{i}]"
                     for i, (s, e) in enumerate(keep))
    graph += ";" + "".join(f"[a{i}]" for i in range(len(keep))) + f"concat=n={len(keep)}:v=0:a=1[out]"
    with scratch(ws) as tmp:
        out = os.path.join(tmp, "audio.flac")
        # FLAC output: the edit adds no second lossy encode. Float decoder output is still converted to integer
        # samples, and quality lost before staging stays lost.
        rc, _, err = run([ffmpeg, "-nostdin", "-v", "error", *SAFE_INPUT, "-i", audio, "-filter_complex", graph, "-map", "[out]",
                          "-map_metadata", "-1", "-map_chapters", "-1", "-c:a", "flac", "-f", "flac", out],
                         1800, "ffmpeg trim")
        if rc:
            raise IntakeError(f"ffmpeg trim failed: {err or f'exit {rc}'}")
        edit = {"parent": m["id"], "parent_sha256": m["audio"]["sha256"], "keep": keep}
        return finish(ws, tmp, out, sha256_file(out), item_id, m["source"], edit, sum(e - s for s, e in keep))


def safe_name(text, what):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', "_", text).strip().rstrip(". ")
    if not name or len(name) > 120 or name.startswith((".", "-")) or name.split(".")[0].upper() in RESERVED:
        raise IntakeError(f"--{what} {text!r} cannot be used as a file or directory name")
    return name


def cmd_import(args):
    d, m, audio = load_item(args.item)
    lib = real_dir(args.library, "library")
    if inside(d, lib):
        raise IntakeError("the item is staged inside the library; stage items in a workspace outside it")
    if args.track is not None and not 1 <= args.track <= 999:
        raise IntakeError("--track must be between 1 and 999")
    parts = [IMPORT_DIR, safe_name(args.artist, "artist"), safe_name(args.album, "album")]
    name = (f"{args.track:02d} - " if args.track else "") + safe_name(args.title, "title") + "." + m["audio"]["file"].split(".")[1]
    rel, sha, prev = "/".join(parts + [name]), m["audio"]["sha256"], m.get("import")
    if prev and prev["path"] != rel and os.path.lexists(os.path.join(lib, *prev["path"].split("/"))):
        raise IntakeError(f"this item is already imported as {prev['path']}; remove that file before importing it elsewhere")
    dest_dir = lib
    for part in parts:
        dest_dir = os.path.join(dest_dir, part)
        if os.path.lexists(dest_dir):
            real_dir(dest_dir, "library directory")
        else:
            os.mkdir(dest_dir)
    dest = os.path.join(dest_dir, name)
    record = {"path": rel, "sha256": sha, "artist": args.artist, "album": args.album, "title": args.title,
              "track": args.track}
    existing = os.path.lexists(dest)
    if existing:
        # Tagging may remux differently each time, so a repeat is recognised by the recorded metadata and library hash.
        regular_file(dest, "existing library file")
        if not (prev and {k: prev.get(k) for k in record} == record and sha256_file(dest) == prev["library_sha256"]):
            raise IntakeError(f"a different file already exists at {dest}; nothing was changed")
    else:
        tags = {"title": args.title, "artist": args.artist, "album_artist": args.artist, "album": args.album}
        if args.track:
            tags["track"] = str(args.track)
        # A fresh hidden directory gives ffmpeg a path with the real extension; it is removed afterwards.
        tmpd = tempfile.mkdtemp(prefix=".import-", dir=dest_dir)
        try:
            tmp = os.path.join(tmpd, "audio." + m["audio"]["file"].split(".")[1])
            tag_copy(audio, tmp, tags)
            # A new inode inherits the library's default ACL; the staged file keeps its own permissions.
            os.chmod(tmp, 0o644)
            record["library_sha256"] = sha256_file(tmp)
            with getattr(CONTROL, "publish", None) or contextlib.nullcontext():
                cancel = getattr(CONTROL, "cancel", None)
                if cancel and cancel.is_set():
                    raise IntakeError("import cancelled before publication")
                try:
                    os.link(tmp, dest)  # atomic and never replaces an existing name
                except FileExistsError:
                    raise IntakeError(f"a file appeared at {dest} during import; nothing was changed") from None
                if prev:
                    record.update({key: prev[key] for key in ('added_by', 'added_at', 'automatic_title') if key in prev})
                else:
                    record['added_at'] = datetime.now(timezone.utc).isoformat()
                    if getattr(args, 'added_by', None):
                        record['added_by'] = args.added_by
                    record['automatic_title'] = getattr(args, 'automatic_title', False)
                m['import'] = record
                try:
                    write_manifest(d, m)
                except OSError:
                    os.unlink(dest)
                    raise
                committed = getattr(CONTROL, "committed", None)
                if committed:
                    committed()
        finally:
            shutil.rmtree(tmpd, ignore_errors=True)
    return {"item": d, "imported": dest, "existing": existing, "manifest": m}
