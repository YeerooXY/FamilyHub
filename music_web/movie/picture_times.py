"""When a Matroska film shows the picture subtitles it holds, read from the index of the file.

A Blu-ray keeps its subtitles as pictures. Their words are out of reach, but their times are exact, and the index names every one.
That takes half a minute in a 74 GB film; listening to all of it takes a quarter of an hour (24 Dec 2026).
"""
from ..library.audio_tracks import COMMENT
from .movie_subtitles import LANGUAGES


SEGMENT, SEEK_HEAD, INFO, TRACKS, CLUSTER, CUES = 0x18538067, 0x114D9B74, 0x1549A966, 0x1654AE6B, 0x1F43B675, 0x1C53BB6B
SEEK, SEEK_ID, SEEK_POSITION, SCALE = 0x4DBB, 0x53AB, 0x53AC, 0x2AD7B1
TRACK, TRACK_NUMBER, TRACK_CODEC, TRACK_NAME, TRACK_FORCED = 0xAE, 0xD7, 0x86, 0x536E, 0x55AA
TRACK_LANGUAGE, TRACK_LANGUAGE_NEW = 0x22B59C, 0x22B59D  # 'eng', and 'en' or 'en-US' in newer files
CUE, CUE_TIME, CUE_POSITIONS, CUE_TRACK, CUE_CLUSTER, CUE_BLOCK = 0xBB, 0xB3, 0xB7, 0xF7, 0xF1, 0xF0
PICTURES = b'S_HDMV/PGS'
CLEARED = 100  # bytes; a smaller block only takes the last picture away
LONGEST = 10_000  # milliseconds that one picture counts, also when nothing takes it away
PART_LIMIT = 64 << 20


def number(data, at, marked=False):
    """(a number of varying length, where it ends). An element's name keeps the bits that mark its length."""
    length = 9 - data[at].bit_length()
    if length > 8 or at + length > len(data):
        raise ValueError('Invalid Matroska number.')
    value = int.from_bytes(data[at:at + length], 'big')
    return value if marked else value & ((1 << 7 * length) - 1), at + length


def parts(data):
    """(name, content) of each element."""
    at = 0
    while at < len(data):
        name, at = number(data, at, marked=True)
        size, at = number(data, at)
        if size > len(data) - at:
            raise ValueError('Matroska element out of range.')
        yield name, data[at:at + size]
        at += size


def integers(data):
    return {name: int.from_bytes(content, 'big') for name, content in parts(data)}


class Matroska:
    def __init__(self, file):
        self.file, self.scale, self.places, self.tracks = file, 1_000_000, {}, []
        name, start, end = self.element(0)
        while name != SEGMENT:
            name, start, end = self.element(end)
        self.start = start
        while name != CLUSTER:
            name, start, end = self.element(self.start if name == SEGMENT else end)
            if name == SEEK_HEAD:
                for _, entry in (part for part in parts(self.read(start, end)) if part[0] == SEEK):
                    entry = integers(entry)
                    self.places[entry[SEEK_ID]] = self.start + entry[SEEK_POSITION]
            elif name == INFO:
                self.scale = next((int.from_bytes(content, 'big') for part, content in parts(self.read(start, end)) if part == SCALE),
                                  self.scale)
            elif name == TRACKS:
                self.tracks = [dict(parts(track)) for part, track in parts(self.read(start, end)) if part == TRACK]

    def element(self, at):
        """(name, start, end) of the element that begins at a place in the file."""
        self.file.seek(at)
        head = self.file.read(12)
        if not head:
            raise ValueError('The Matroska file ended early.')
        name, after = number(head, 0, marked=True)
        size, after = number(head, after)
        return name, at + after, at + after + size

    def read(self, start, end):
        if end - start > PART_LIMIT:
            raise ValueError('Matroska element too large.')
        self.file.seek(start)
        data = self.file.read(end - start)
        if len(data) != end - start:
            raise ValueError('The Matroska file ended early.')
        return data

    def index(self):
        """{track: [(milliseconds, its cluster, its block in there)]}, in the order of time."""
        name, start, end = self.element(self.places[CUES])
        if name != CUES:
            raise ValueError('The Matroska index is not where it should be.')
        found = {}
        for _, point in (part for part in parts(self.read(start, end)) if part[0] == CUE):
            time = int.from_bytes(dict(parts(point))[CUE_TIME], 'big') * self.scale // 1_000_000
            for place in (integers(content) for part, content in parts(point) if part == CUE_POSITIONS):
                if CUE_BLOCK in place:
                    found.setdefault(place[CUE_TRACK], []).append((time, self.start + place[CUE_CLUSTER], place[CUE_BLOCK]))
        return {track: sorted(entries) for track, entries in found.items()}

    def block_size(self, cluster, block):
        _, start, _ = self.element(cluster)
        _, start, end = self.element(start + block)
        return end - start


def picture_times(file, code, lines):
    """[(start, end)] in milliseconds of the picture subtitles that go with the dialogue, or [] when the file has none.

    They come in the language asked for, or in English, or in any other. Tracks with commentary or with forced lines only follow
    other words, and so does one that shows much less than the `lines` of the text to be timed.
    """
    film = Matroska(file)
    entries = film.index()
    fitting = []
    for track in film.tracks:
        name = track.get(TRACK_NAME, b'').decode('utf-8', 'replace')
        shown = entries.get(int.from_bytes(track[TRACK_NUMBER], 'big'), [])
        if (track.get(TRACK_CODEC, b'').startswith(PICTURES) and not int.from_bytes(track.get(TRACK_FORCED, b''), 'big')
                and not COMMENT.search(name) and 'forced' not in name.casefold() and len(shown) * 3 >= lines * 2):
            spoken = (track.get(TRACK_LANGUAGE_NEW) or track.get(TRACK_LANGUAGE) or b'eng').decode('ascii', 'replace').split('-')[0]
            fitting.append((spoken not in LANGUAGES[code], spoken not in LANGUAGES['en'], len(fitting), shown))
    if not fitting:
        return []
    shown = min(fitting, key=lambda fit: fit[:3])[3]
    pictures = [film.block_size(*place) > CLEARED for _, *place in shown]
    times = [time for time, *_ in shown]
    return [(start, min(end, start + LONGEST)) for picture, start, end in zip(pictures, times, [*times[1:], times[-1] + LONGEST])
            if picture and end > start]
