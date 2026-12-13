"""Quality of the stored source recording."""

import os

from .library_index import library_folders
from ..logs import swallowed

LOSSLESS = {'flac', 'alac', 'wav', 'ape', 'wavpack', 'tta', 'shorten', 'mlp', 'truehd'}


def is_lossless(codec):
    return isinstance(codec, str) and (codec in LOSSLESS or
        codec.startswith('pcm_') and codec not in ('pcm_alaw', 'pcm_mulaw'))


def quality(manifest=None):
    manifest = manifest or {}
    audio = manifest.get('audio') or {}
    codec = (audio.get('codec') or '').lower() or None
    rate = audio.get('bit_rate')
    return dict(codec=codec, bitrate_kbps=round(rate / 1000) if type(rate) is int and rate > 0 else None,
                lossless=is_lossless(codec), source='local' if manifest.get('source', {}).get('kind') == 'local' else 'youtube')


def search_quality(results, index, workspace, intake):
    folders = None
    for track in results:
        track['quality'] = quality()
        identifier = track['id']
        if not isinstance(identifier, str) or not intake.VID_RE.fullmatch(identifier):
            continue
        if index is not None and (rows := index.query(identifier=identifier)):
            track['quality'] = rows[0]['quality']
            continue
        if folders is None:
            folders = library_folders(workspace, intake.ID_RE)
        stored = None
        for folder in sorted(folders.get(identifier, ())):
            try:
                _, manifest = intake.read_manifest(os.path.join(workspace, folder))
            except (OSError, intake.IntakeError) as error:
                swallowed(__name__, "search_quality", error)
                continue
            if manifest['source'].get('id') == identifier:
                stored = manifest
                if manifest['import']:
                    break
        if stored:
            track['quality'] = quality(stored)
