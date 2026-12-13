"""Scratch-space accounting and preview eviction for the music web server."""
import json
import os
import re
import time
from contextlib import suppress
from ..logs import swallowed


def scratch_size(workspace, library, intake):
    size = 0
    for root, dirs, files in os.walk(workspace, followlinks=False):
        dirs[:] = [d for d in dirs if not intake.is_link(os.path.join(root, d))]
        if root == workspace:
            # Keep durable assets and the movie catalogue outside the acquisition quota.
            dirs[:] = [d for d in dirs if d not in
                       (".app-updates", ".listening-versions", ".finished-audio", ".discovery", ".library-loudness-v1")]
            for name in dirs[:]:
                if not intake.ID_RE.fullmatch(name):
                    continue
                try:
                    manifest = os.path.join(root, name, "manifest.json")
                    intake.regular_file(manifest, "manifest")
                    with open(manifest, encoding="utf-8") as file:
                        data = json.loads(file.read(65536))
                        record = data.get("import") if isinstance(data, dict) else None
                    if not isinstance(record, dict) or not isinstance(record.get("path"), str):
                        continue
                    target = os.path.join(library, *record["path"].split("/"))
                    if intake.inside(target, library):
                        intake.regular_file(target, "published audio")
                        dirs.remove(name)
                except (OSError, ValueError, intake.IntakeError) as error:
                    swallowed(__name__, "scratch_size", error)
        for name in files:
            path = os.path.join(root, name)
            with suppress(OSError):
                if not intake.is_link(path) and (root != workspace or not re.fullmatch(r'\.(?:movie|song)-index\.sqlite3(?:-wal|-shm|-journal)?', name)):
                    size += os.stat(path).st_size
    return size
def preview_victims(jobs, exclude=None):
    """Keep audible/recently requested segments and the next deck alive."""
    now = time.time()
    return sorted((j for j in jobs if j is not exclude and j["preview_state"] == "ready"
                   and not j.get("current") and not j.get("analyzing")
                   and (j.get("priority") != 1 or j["cancel"].is_set())
                   and now - j.get("accessed", 0) > 15),
                  key=lambda j: (-j["priority"], j["created"]))
