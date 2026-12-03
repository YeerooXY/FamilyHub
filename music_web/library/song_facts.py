"""Song facts for Quick play: a release year per song and a language per artist.

Years come from Deezer's public API: the earliest release date among Deezer's versions of the song, so a
"2018 Remaster" of a 1983 song still counts as 1983. Only artist names and titles are sent. Years are kept
in .song-facts.json in the workspace and looked up slowly in the background.

Language is guessed per artist from the titles in the library, without any network request: Hungarian
letters (ő, ű) and common Hungarian words mark Hungarian; Cyrillic and common German, French or Spanish
words mark another language; everything else counts as English."""
import json
import logging
import os
import re
import threading
import time
from urllib.parse import urlencode

from .catalog_search import clean_title, first_artist
from ..playlist.link_playlists import _deezer
from ..listening.radio import _key

log = logging.getLogger(__name__)

RECHECK_SECONDS = 30 * 86400
VERSIONS = 3
_HU_LETTERS = re.compile(r"[őűŐŰ]")
_HU_ACCENTS = re.compile(r"[áéíóúÁÉÍÓÚ]")
_CYRILLIC = re.compile(r"[Ѐ-ӿ]")
_HU_WORDS = {
    "és", "nem", "vagy", "van", "egy", "az", "szerelem", "szív", "éjjel", "én", "még", "már", "csak", "úgy",
    "így", "mint", "hogy", "neked", "nekem", "veled", "vagyok", "lesz", "volt", "kell", "minden", "semmi",
    "soha", "mindig", "most", "holnap", "tegnap", "magyar", "dal", "szeretlek", "szeret", "élet", "világ",
    "város", "utca", "haza", "anya", "lány", "fiú", "ember", "isten", "kis", "nagy", "szép", "jó", "rossz",
    "új", "régi", "fekete", "fehér", "piros", "kék", "zöld", "nyár", "tél", "ősz", "tavasz", "hol", "ki",
    "mit", "miért", "nélküled", "velem", "rólad", "hajnal", "este", "reggel", "éjszaka", "álom", "szabad",
}
_OTHER_WORDS = {
    "der", "die", "das", "und", "ich", "nicht", "du", "mein", "dich", "mich", "ist", "ein", "eine", "wir",
    "le", "la", "les", "je", "tu", "et", "pas", "mon", "ma", "une", "des", "que", "qui", "pour", "avec",
    "el", "los", "las", "y", "mi", "corazón", "amor", "por", "con", "para", "una", "yo", "eres",
    "wie", "diese", "dieser", "hier", "kommt", "auf", "mit", "zu", "von", "im", "nur", "noch", "alles",
    "liebe", "nacht", "tag", "tage", "welt", "zeit", "herz", "immer", "wieder", "kein", "keine", "bis",
    "toten", "hosen", "leben", "sein", "dein", "für", "über", "schön", "jour", "nuit", "rien", "toujours",
    "vie", "mais", "dans", "est", "cette", "sur", "vida", "noche", "sin", "como", "tengo", "quiero",
}


def title_language(text):
    """Scores one title: positive for Hungarian, negative for another non-English language."""
    words = set(re.findall(r"[^\W\d_]+", (text or "").casefold()))
    if _CYRILLIC.search(text or ""):
        return -3
    score = 3 * bool(_HU_LETTERS.search(text or "")) + 2 * len(words & _HU_WORDS) + bool(_HU_ACCENTS.search(text or ""))
    return score - 2 * len(words & _OTHER_WORDS)


def artist_key(name):
    """The normalized artist name the language map uses."""
    return _key(first_artist(name or ""))


def artist_languages(tracks):
    """Maps a normalized artist name to "hu", "en" or "other" from all of that artist's titles."""
    scores, names = {}, {}
    for track in tracks:
        artist = artist_key(track.get("channel", ""))
        if not artist:
            continue
        names.setdefault(artist, first_artist(track.get("channel", "")))
        hu, other, count = scores.get(artist, (0, 0, 0))
        score = title_language(f"{track.get('title', '')} {track.get('library_album', '')}")
        scores[artist] = (hu + (score >= 2), other + (score <= -2), count + 1)
    result = {}
    for artist, (hu, other, count) in scores.items():
        # The artist name itself counts too: Hungarian bands often have Hungarian names.
        named = title_language(names.get(artist, artist))
        if hu >= max(1, count * .3) or named >= 3:
            result[artist] = "hu"
        elif other >= max(1, count * .5) or named <= -3:
            result[artist] = "other"
        else:
            result[artist] = "en"
    return result


def release_year(artist, title, read=_deezer):
    """The earliest release year among Deezer's versions of the song, or None when Deezer has no match."""
    artist = first_artist(artist or "")
    title = clean_title(artist, title or "")
    title = re.sub(r"\s*[\[(][^\])]*[\])]", "", title).strip() or title
    if not artist or not title:
        return None
    rows = read("search?" + urlencode(dict(q=f'artist:"{artist}" track:"{title}"', limit=10))).get("data") or []
    matches = [row for row in rows if isinstance(row, dict) and _key((row.get("artist") or {}).get("name")) == _key(artist)
               and _key(title) in _key(re.sub(r"\s*[\[(][^\])]*[\])]", "", row.get("title") or ""))]
    years = []
    for row in matches[:VERSIONS]:
        track = read(f"track/{int(row['id'])}")
        date = str(track.get("release_date") or "")
        if re.fullmatch(r"[12][0-9]{3}-[0-9]{2}-[0-9]{2}", date):
            years.append(int(date[:4]))
    return min(years) if years else None


class SongFacts:
    def __init__(self, workspace, read=_deezer, clock=time.time):
        self.path = os.path.join(workspace, ".song-facts.json")
        self.read, self.clock = read, clock
        self.lock = threading.Lock()
        try:
            with open(self.path, encoding="utf-8") as file:
                self.facts = json.load(file)
            if not isinstance(self.facts, dict):
                raise ValueError
        except (OSError, ValueError):
            self.facts = {}

    def year(self, song_id):
        with self.lock:
            return (self.facts.get(song_id) or {}).get("y")

    def due(self, tracks):
        now = self.clock()
        with self.lock:
            return [t for t in tracks if t.get("id") and (t["id"] not in self.facts or (
                self.facts[t["id"]].get("y") is None and now - self.facts[t["id"]].get("t", 0) > RECHECK_SECONDS))]

    def update(self, track):
        try:
            year = release_year(track.get("channel", ""), track.get("title", ""), self.read)
        except (OSError, ValueError, KeyError, TypeError) as error:
            log.info("song facts: Deezer lookup failed (%s)", type(error).__name__)
            return False
        except Exception as error:  # PlaylistError: Deezer reported an error for this query
            log.info("song facts: no Deezer match (%s)", type(error).__name__)
            year = None
        with self.lock:
            self.facts[track["id"]] = {"y": year, "t": int(self.clock())}
        return True

    def save(self):
        with self.lock:
            data = json.dumps(self.facts, separators=(",", ":"))
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as file:
            file.write(data)
        os.replace(tmp, self.path)

    def run(self, library_tracks, idle=lambda: True, pause=1.5):
        """Background loop: looks up a few songs at a time while the server is not busy."""
        while True:
            time.sleep(60)
            try:
                due = self.due(library_tracks())
            except Exception:  # noqa: BLE001 - the library can be mid-scan; try again next round
                continue
            if due:
                log.info("song facts: %d songs need a release year", len(due))
            changed = 0
            for track in due:
                if not idle():
                    break
                if not self.update(track):
                    break  # Deezer is down or limiting; wait for the next round.
                changed += 1
                if changed % 25 == 0:
                    self.save()
                time.sleep(pause)
            if changed:
                self.save()
