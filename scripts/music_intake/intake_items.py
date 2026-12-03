# Part of scripts/music-intake.py: item manifests and finishing an item.
# Runs inside that script's namespace (see the loader there), so names are shared.
def validate(m, dirname):
    def need(ok, field):
        if not ok:
            raise IntakeError(f"malformed manifest: {field}")
    need(isinstance(m, dict) and m.get("schema") == 1, "schema")
    need(isinstance(m.get("id"), str) and ID_RE.fullmatch(m["id"]) and m["id"] == dirname, "id must match the item directory")
    a, s, e, imp = m.get("audio"), m.get("source"), m.get("edit"), m.get("import")
    need(isinstance(a, dict), "audio")
    need(isinstance(a.get("file"), str) and AUDIO_RE.fullmatch(a["file"])
         and a["file"].split(".")[1] in EXTENSIONS, "audio.file")
    need(isinstance(a.get("sha256"), str) and SHA_RE.fullmatch(a["sha256"]), "audio.sha256")
    need(isnum(a.get("duration")) and a["duration"] > 0, "audio.duration")
    need(all(type(a.get(k)) is int and a[k] > 0 for k in ("sample_rate", "channels", "size")), "audio numbers")
    need(isinstance(a.get("codec"), str) and (a.get("bit_rate") is None or type(a["bit_rate"]) is int), "audio.codec")
    need(isinstance(s, dict) and s.get("kind") in ("youtube", "local"), "source.kind")
    if s["kind"] == "youtube":
        need(isinstance(s.get("id"), str) and VID_RE.fullmatch(s["id"]) and s.get("url") == WATCH + s["id"], "source.url")
    need(m["id"].startswith("edit-") == (e is not None), "edit")
    if e is not None:
        need(isinstance(e, dict) and isinstance(e.get("parent"), str) and ID_RE.fullmatch(e["parent"])
             and isinstance(e.get("parent_sha256"), str) and SHA_RE.fullmatch(e["parent_sha256"]), "edit.parent")
        need(isinstance(e.get("keep"), list) and e["keep"] and all(
            isinstance(k, list) and len(k) == 2 and isnum(k[0]) and isnum(k[1]) and 0 <= k[0] < k[1]
            for k in e["keep"]), "edit.keep")
    if imp is not None:
        parts = imp.get("path").split("/") if isinstance(imp, dict) and isinstance(imp.get("path"), str) else []
        need(len(parts) == 4 and parts[0] == IMPORT_DIR and "\\" not in imp["path"]
             and not any(p in ("", ".", "..") for p in parts), "import.path")
        need(imp.get("sha256") == a["sha256"], "import.sha256")
        need(isinstance(imp.get("library_sha256"), str) and SHA_RE.fullmatch(imp["library_sha256"]), "import.library_sha256")
        need("automatic_title" not in imp or type(imp["automatic_title"]) is bool, "import.automatic_title")


def read_manifest(path):
    """Read and validate a manifest without opening the staged audio."""
    d = real_dir(path, "item")
    mf = os.path.join(d, "manifest.json")
    if regular_file(mf, "manifest").st_size > 1 << 20:
        raise IntakeError("malformed manifest: too large")
    try:
        with open(mf, encoding="utf-8") as fh:
            m = json.load(fh)
    except ValueError:
        raise IntakeError("malformed manifest: not valid JSON")
    validate(m, os.path.basename(d))
    return d, m


def load_item(path):
    """Return (item dir, manifest, audio path) after checking structure, links and the staged SHA-256."""
    d, m = read_manifest(path)
    audio = os.path.join(d, m["audio"]["file"])
    regular_file(audio, "staged audio")
    if sha256_file(audio) != m["audio"]["sha256"]:
        raise IntakeError("staged audio no longer matches the SHA-256 in its manifest")
    return d, m, audio


def write_manifest(d, m):
    fd, tmp = tempfile.mkstemp(prefix=".manifest-", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(m, fh, indent=1, sort_keys=True)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, os.path.join(d, "manifest.json"))
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tmp)


@contextlib.contextmanager
def scratch(workspace):
    d = tempfile.mkdtemp(prefix=".tmp-", dir=workspace)
    try:
        yield d
    finally:
        shutil.rmtree(d, ignore_errors=True)  # already renamed away after a successful publish


def existing_item(workspace, item_id):
    d = os.path.join(workspace, item_id)
    if os.path.lexists(d):
        d, m, _ = load_item(d)
        return {"item": d, "existing": True, "manifest": m}


def finish(workspace, tmp, audio, sha, item_id, source, edit, expect_duration=None, source_duration=None):
    """Probe and fully decode the audio in tmp, write its manifest, then publish tmp as the item directory."""
    found = existing_item(workspace, item_id)
    if found:
        return found
    info = probe(audio)
    decoded_duration = decode_check(audio, info["duration"])
    if source_duration is not None and abs(decoded_duration - source_duration) > max(2, source_duration * .02):
        raise IntakeError("decoded duration does not match extraction metadata")
    if expect_duration is not None and abs(info["duration"] - expect_duration) > 0.1:
        raise IntakeError(f"trimmed audio lasts {info['duration']} s, expected {expect_duration} s")
    name = os.path.basename(audio)
    m = {"schema": 1, "id": item_id, "source": source, "edit": edit, "import": None,
         "audio": {"file": name, "sha256": sha, "size": os.path.getsize(audio), **info}}
    validate(m, item_id)
    write_manifest(tmp, m)
    dest = os.path.join(workspace, item_id)
    os.rename(tmp, dest)
    os.chmod(os.path.join(dest, name), 0o444)
    return {"item": dest, "existing": False, "manifest": m}


# ---- commands ----
