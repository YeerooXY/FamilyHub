#!/usr/bin/env python3
"""FamilyHub administrator music intake: search, fetch, stage, trim and import audio.

Stdlib orchestration around yt-dlp, ffprobe and ffmpeg (all found on PATH).
Each staged item is one directory holding the audio bytes and manifest.json.
Staged bytes are never modified; a trim derives a new item. See docs/MUSIC_INTAKE.md.
"""
import argparse, collections, logging, contextlib, hashlib, json, math, os, queue, re, shutil, signal, stat, subprocess, sys, tempfile, threading, time, urllib.parse
from datetime import datetime, timezone

# The script is one module made of ordered parts in music_intake/. Each part runs in this module's namespace,
# so every name stays patchable here and the settings create_app assigns reach all of them.
_PARTS = ("intake_basics", "intake_probe", "intake_items", "intake_youtube", "intake_media", "intake_preview", "intake_import")
_PARTS_DIR = os.path.join(os.path.dirname(os.path.realpath(__file__)), "music_intake")
for _part in _PARTS:
    _path = os.path.join(_PARTS_DIR, _part + ".py")
    with open(_path, encoding="utf-8") as _handle:
        exec(compile(_handle.read(), _path, "exec"), globals())

def dispatch(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="command", required=True)
    p = sub.add_parser("search", help="list public YouTube results; downloads nothing")
    p.add_argument("query")
    p.add_argument("--limit", type=int, default=5)
    p.set_defaults(fn=cmd_search)
    p = sub.add_parser("fetch", help="download the best audio of one YouTube video into a staged item")
    p.add_argument("url")
    p.add_argument("--workspace", required=True)
    p.set_defaults(fn=cmd_fetch)
    p = sub.add_parser("stage", help="copy a local audio file into a staged item")
    p.add_argument("file")
    p.add_argument("--workspace", required=True)
    p.set_defaults(fn=cmd_stage)
    p = sub.add_parser("trim", help="derive a new FLAC item that keeps the given intervals")
    p.add_argument("item", help="path of a staged item directory")
    p.add_argument("--keep", action="append", required=True, metavar="START:END", help="seconds; repeat to keep several parts")
    p.set_defaults(fn=cmd_trim)
    p = sub.add_parser("import", help=f"copy a staged item into '{IMPORT_DIR}' in the music library")
    p.add_argument("item", help="path of a staged item directory")
    p.add_argument("--library", required=True)
    p.add_argument("--artist", required=True)
    p.add_argument("--album", required=True)
    p.add_argument("--title", required=True)
    p.add_argument("--track", type=int)
    p.set_defaults(fn=cmd_import)
    args = ap.parse_args(argv)
    return args.fn(args)


def main(argv=None):
    try:
        print(json.dumps(dispatch(argv), indent=1))
        return 0
    except IntakeError as e:
        print(f"music-intake: {e}", file=sys.stderr)
    except OSError as e:
        print(f"music-intake: {type(e).__name__}: {e}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
