"""Pure row parsers and compact recording signal array for MusicBrainz dumps."""
import re
import struct

ISRC_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$")
MBID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
COUNTRY_RE = re.compile(r"^[A-Z]{2}$")
PAGE_BITS = 12
PAGE_SIZE = 1 << PAGE_BITS


def unescape_pg(value):
    if value == r"\N":
        return None
    if "\\" not in value:
        return value
    return value.replace(r"\t", "\t").replace(r"\n", "\n").replace(r"\r", "\r").replace(r"\\", "\\")


def pg_int(value):
    return int(value) if value and value != r"\N" and re.fullmatch(r"-?[0-9]+", value) else None


class CompactSignalArray:
    """Paged bytearray indexed by recording id: bit 7 is has_isrc, bits 0-6 are track_count (max 127)."""

    def __init__(self):
        self.pages = {}

    def _page(self, page_idx):
        page = self.pages.get(page_idx)
        if page is None:
            page = bytearray(PAGE_SIZE)
            self.pages[page_idx] = page
        return page

    def mark_isrc(self, rec_id):
        if rec_id is not None and rec_id >= 0:
            self._page(rec_id >> PAGE_BITS)[rec_id & (PAGE_SIZE - 1)] |= 0x80

    def inc_track(self, rec_id):
        if rec_id is not None and rec_id >= 0:
            page = self._page(rec_id >> PAGE_BITS)
            off = rec_id & (PAGE_SIZE - 1)
            cur = page[off] & 0x7F
            if cur < 127:
                page[off] = (page[off] & 0x80) | (cur + 1)

    def get(self, rec_id):
        if rec_id is None or rec_id < 0:
            return False, 0
        page = self.pages.get(rec_id >> PAGE_BITS)
        if page is None:
            return False, 0
        val = page[rec_id & (PAGE_SIZE - 1)]
        return bool(val & 0x80), val & 0x7F

    def save(self, path, guard_path):
        guard_path(path)
        tmp = path.with_name(path.name + ".tmp")
        with tmp.open("wb") as fh:
            fh.write(b"FHS1")
            fh.write(struct.pack("<I", len(self.pages)))
            for page_idx, page in sorted(self.pages.items()):
                fh.write(struct.pack("<I", page_idx))
                fh.write(page)
        tmp.replace(path)

    @classmethod
    def load(cls, path, guard_path):
        guard_path(path)
        arr = cls()
        with path.open("rb") as fh:
            if fh.read(4) != b"FHS1":
                raise ValueError("Invalid CompactSignalArray header")
            (count,) = struct.unpack("<I", fh.read(4))
            for _ in range(count):
                (page_idx,) = struct.unpack("<I", fh.read(4))
                arr.pages[page_idx] = bytearray(fh.read(PAGE_SIZE))
        return arr


def parse_lookup_name_row(cols):
    if len(cols) >= 2 and (row_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[1])):
        return row_id, name.strip()
    return None


def parse_artist_row(cols):
    if len(cols) < 12 or (artist_id := pg_int(cols[0])) is None:
        return None
    mbid = (unescape_pg(cols[1]) or "").lower()
    name = unescape_pg(cols[2])
    sort_name = unescape_pg(cols[3]) or name
    if not MBID_RE.fullmatch(mbid) or not name:
        return None
    return artist_id, mbid, name, sort_name, pg_int(cols[4]), pg_int(cols[7]), pg_int(cols[10]), pg_int(cols[11])


def parse_artist_credit_row(cols):
    if len(cols) >= 2 and (ac_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[1])):
        return ac_id, name
    return None


def parse_artist_credit_name_row(cols):
    if len(cols) >= 4 and (ac_id := pg_int(cols[0])) is not None and (pos := pg_int(cols[1])) is not None:
        if (artist_id := pg_int(cols[2])) is not None and (name := unescape_pg(cols[3])):
            return ac_id, pos, artist_id, name
    return None


def parse_recording_row(cols):
    if len(cols) < 9 or cols[8] == "t":
        return None
    rec_id, mbid, title, ac_id, length_ms = (
        pg_int(cols[0]), (unescape_pg(cols[1]) or "").lower(), unescape_pg(cols[2]), pg_int(cols[3]), pg_int(cols[4])
    )
    if rec_id is not None and MBID_RE.fullmatch(mbid) and title and ac_id is not None:
        return rec_id, mbid, title, ac_id, length_ms if length_ms and length_ms > 0 else None
    return None


def parse_isrc_row(cols):
    if len(cols) >= 3 and (rec_id := pg_int(cols[1])) is not None:
        code = (unescape_pg(cols[2]) or "").strip().upper()
        if ISRC_RE.fullmatch(code):
            return rec_id, code
    return None


def parse_recording_alias_row(cols):
    if len(cols) >= 3 and (rec_id := pg_int(cols[1])) is not None and (name := unescape_pg(cols[2])):
        return rec_id, name.strip()
    return None


def parse_release_group_row(cols):
    if len(cols) >= 5 and (rg_id := pg_int(cols[0])) is not None:
        mbid = (unescape_pg(cols[1]) or "").lower()
        title = unescape_pg(cols[2])
        if MBID_RE.fullmatch(mbid) and title:
            return rg_id, mbid, title, pg_int(cols[3]), pg_int(cols[4])
    return None


def parse_rg_secondary_row(cols):
    if len(cols) >= 2 and (rg_id := pg_int(cols[0])) is not None and (sec_type := pg_int(cols[1])) is not None:
        return rg_id, sec_type
    return None


def parse_release_row(cols):
    if len(cols) >= 6 and (rel_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[2])):
        lang_id = pg_int(cols[7]) if len(cols) > 7 else None
        return rel_id, name, pg_int(cols[4]), pg_int(cols[5]), lang_id
    return None


def parse_release_country_row(cols):
    if len(cols) >= 3 and (rel_id := pg_int(cols[0])) is not None and (yr := pg_int(cols[2])) and 1850 <= yr <= 2100:
        return rel_id, yr
    return None


def parse_release_unknown_country_row(cols):
    if len(cols) >= 2 and (rel_id := pg_int(cols[0])) is not None and (yr := pg_int(cols[1])) and 1850 <= yr <= 2100:
        return rel_id, yr
    return None


def parse_medium_row(cols):
    if len(cols) >= 3 and (med_id := pg_int(cols[0])) is not None and (rel_id := pg_int(cols[1])) is not None:
        disc = pg_int(cols[2]) or 1
        track_count = pg_int(cols[7]) if len(cols) > 7 else None
        return med_id, rel_id, disc, track_count
    return None


def parse_track_row(cols):
    if len(cols) < 5 or (len(cols) > 11 and cols[11] == "t"):
        return None
    if (rec_id := pg_int(cols[2])) is not None and (med_id := pg_int(cols[3])) is not None and (pos := pg_int(cols[4])) is not None:
        return rec_id, med_id, pos
    return None


def parse_language_row(cols):
    if len(cols) < 5 or (lang_id := pg_int(cols[0])) is None:
        return None
    for idx in (3, 6, 1):
        if len(cols) > idx and (code := unescape_pg(cols[idx])):
            clean = code.strip().lower()
            if clean and clean != "und":
                return lang_id, clean
    return None


def parse_l_recording_work_row(cols):
    if len(cols) >= 4 and (rec_id := pg_int(cols[2])) is not None and (work_id := pg_int(cols[3])) is not None:
        return rec_id, work_id
    return None


def parse_work_language_row(cols):
    if len(cols) >= 2 and (work_id := pg_int(cols[0])) is not None and (lang_id := pg_int(cols[1])) is not None:
        return work_id, lang_id
    return None


def parse_iso_3166_1_row(cols):
    if len(cols) >= 2 and (area_id := pg_int(cols[0])) is not None:
        code = (unescape_pg(cols[1]) or "").strip().upper()
        if COUNTRY_RE.fullmatch(code):
            return area_id, code
    return None


def parse_genre_row(cols, common):
    if len(cols) >= 3 and (genre_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[2])):
        norm = common.normalize_genre(name)
        if norm:
            return genre_id, norm
    return None


def parse_tag_row(cols):
    if len(cols) >= 2 and (tag_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[1])):
        if name.strip():
            return tag_id, name.strip()
    return None


def parse_entity_tag_row(cols):
    if len(cols) >= 3 and (eid := pg_int(cols[0])) is not None and (tid := pg_int(cols[1])) is not None:
        if (cnt := pg_int(cols[2])) is not None and cnt > 0:
            return eid, tid, cnt
    return None
