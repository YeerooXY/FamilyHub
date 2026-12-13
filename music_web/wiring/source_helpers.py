"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import os
from .app_settings import MAX_VERIFIED_SOURCES
from ..logs import swallowed


def register(app, ctx):
    lib, library_index_now, saved_cache, saved_lock, ws = ctx.lib, ctx.library_index_now, ctx.saved_cache, ctx.saved_lock, ctx.ws

    def source_signature(result):
        intake = app.intake
        path, manifest = result["item"], result["manifest"]
        paths = [ws, path, os.path.join(path, "manifest.json"),
                 os.path.join(path, manifest["audio"]["file"])]
        record = manifest.get("import")
        if record:
            target = os.path.join(lib, *record["path"].split("/"))
            if not intake.inside(target, lib):
                raise intake.IntakeError("library path escaped root")
            paths.append(lib)
            parent = lib
            for part in record["path"].split("/")[:-1]:
                parent = os.path.join(parent, part)
                paths.append(parent)
            paths.append(target)
        if os.path.dirname(path) != ws or not intake.inside(path, ws):
            raise intake.IntakeError("item escaped workspace")
        signature = []
        for name in paths:
            if name in (os.path.join(path, "manifest.json"), os.path.join(path, manifest["audio"]["file"])) or (record and name == target):
                st = intake.regular_file(name, "cached audio or manifest")
            else:
                intake.real_dir(name, "cached directory")
                st = os.stat(name)
                signature.append((st.st_dev, st.st_ino))
                continue
            signature.append((st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns))
        return tuple(signature)

    def saved_source(source_id, imported=True, candidates=None):
        key = (source_id, imported)
        with saved_lock:
            cached = saved_cache.get(key)
        if cached:
            result, signature = cached
            try:
                if source_signature(result) == signature:
                    with saved_lock:
                        if key in saved_cache:
                            saved_cache.move_to_end(key)
                    return result
            except (OSError, app.intake.IntakeError) as error:
                swallowed(__name__, "saved_source", error)
            with saved_lock:
                if saved_cache.get(key) is cached:
                    del saved_cache[key]
        # Hashing a cold song must not hold the library-wide cache mutex.
        if candidates is None and imported and library_index_now() is not None:
            candidates = library_index_now().candidates(source_id)
        entry = validate_source(source_id, imported, candidates)
        with saved_lock:
            if entry:
                saved_cache[key] = entry
                while len(saved_cache) > MAX_VERIFIED_SOURCES:
                    saved_cache.popitem(last=False)
                return entry[0]

    def validate_source(source_id, imported, candidates):
        # Manifests remain the catalogue. Never infer recording identity from a title.
        for name in os.listdir(ws) if candidates is None else candidates:
            if not app.intake.ID_RE.fullmatch(name) or not (name.startswith("yt-" + source_id + "-") or name == source_id and name.startswith("local-")):
                continue
            try:
                path, manifest, audio = app.intake.load_item(os.path.join(ws, name))
                if manifest["edit"] is not None or not ((manifest["source"].get("kind") == "youtube" and manifest["source"].get("id") == source_id) or (manifest["source"].get("kind") == "local" and manifest["id"] == source_id)):
                    continue
                record = manifest.get("import")
                if not imported and record:
                    continue
                if imported:
                    if not record:
                        continue
                    target = os.path.join(lib, *record["path"].split("/"))
                    parent = os.path.dirname(target)
                    while parent != os.path.abspath(lib):
                        app.intake.real_dir(parent, "library directory")
                        parent = os.path.dirname(parent)
                    app.intake.regular_file(target, "library audio")
                    if not app.intake.inside(target, lib):
                        continue
                result = {"item": path, "manifest": manifest, "existing": True}
                signature = source_signature(result)
                # Refuse a cache entry if any input changed during hashing.
                _, checked, _ = app.intake.load_item(path)
                if imported and app.intake.sha256_file(target) != record["library_sha256"]:
                    continue
                if checked != manifest or signature != source_signature(result):
                    continue
                return result, signature
            except (app.intake.IntakeError, OSError) as error:
                swallowed(__name__, "validate_source", error)
                continue

    return SimpleNamespace(saved_source=saved_source)
