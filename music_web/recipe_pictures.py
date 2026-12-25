"""Pictures of recipes (24 Dec 2026): each kept twice as a JPEG, for the recipe's page and for its card, named by its content.

A picture from a web page or a phone is always converted, so nothing but a plain picture is ever stored or shown."""
from contextlib import nullcontext
import hashlib
import os
import re
import secrets
import subprocess
import time

from . import public_fetch
from .resources import audio_command

DOWNLOAD, WAIT, UNUSED = 8 * 1024 * 1024, 10, 30 * 24 * 3600
LARGE = "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'"
SMALL = "scale=480:360:force_original_aspect_ratio=increase:force_divisible_by=2"
KINDS = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n", b"RIFF")


class PictureError(ValueError):
    pass


class RecipePictures:
    def __init__(self, folder, governor=None, fetch=public_fetch.fetch):
        self.folder, self.governor, self.fetch = folder, governor, fetch

    def path(self, digest, small=False):
        return self.folder / f"{digest}{'-s' if small else ''}.jpg"

    def has(self, digest):
        return bool(re.fullmatch(r"[a-f0-9]{64}", digest)) and self.path(digest).is_file()

    def _convert(self, data, scale):
        command = ["ffmpeg", "-v", "error", "-nostdin", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-f", "image2pipe", "-i", "pipe:0",
                   "-frames:v", "1", "-vf", scale, "-q:v", "4", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"]
        deadline = time.monotonic() + WAIT
        while True:  # music work can hold every slot for a moment
            with self.governor.compute(False, wait=False) if self.governor else nullcontext(True) as granted:
                if granted:
                    try:
                        picture = subprocess.run(audio_command(command), input=data, capture_output=True, timeout=15, check=True).stdout
                    except (OSError, subprocess.SubprocessError):
                        raise PictureError("This picture could not be opened. Choose another one.") from None
                    if not picture.startswith(b"\xff\xd8\xff"):
                        raise PictureError("This picture could not be opened. Choose another one.")
                    return picture
            if time.monotonic() >= deadline:
                raise PictureError("The server is busy. Try again in a moment.")
            time.sleep(0.25)

    def save(self, data):
        """Keeps a picture and returns its name."""
        if not data.startswith(KINDS):
            raise PictureError("Choose a JPEG, PNG or WebP picture.")
        large = self._convert(data, LARGE)
        digest = hashlib.sha256(large).hexdigest()
        self.folder.mkdir(parents=True, exist_ok=True)
        for picture, small in ((self._convert(large, SMALL), True), (large, False)):
            target = self.path(digest, small)
            temporary = target.with_suffix("." + secrets.token_hex(8) + ".tmp")
            try:
                temporary.write_bytes(picture)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        return digest

    def bring(self, address):
        """The picture at a public address, kept here. Returns its name, or "" when it cannot be had: a recipe does without."""
        # Several sites offer a small size to other sites; without "resize" the same address gives the picture itself.
        for link in dict.fromkeys((re.sub(r"[?&]resize=\d+(?:,|%2C)\d+$", "", address), address)):
            try:
                return self.save(self.fetch(link, DOWNLOAD, accept="image/jpeg,image/png,image/webp", seconds=10)[2])
            except (*public_fetch.ERRORS, PictureError):
                continue
        return ""

    def tidy(self, used):
        """Removes pictures that no recipe uses and that are older than a month: a recipe can wait that long on someone's device."""
        for path in self.folder.glob("*.jpg"):
            try:
                if path.stem.removesuffix("-s") not in used and time.time() - path.stat().st_mtime > UNUSED:
                    path.unlink()
            except OSError:
                continue
