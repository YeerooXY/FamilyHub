"""The foods of Auchan's online shop (28 Dec 2026), for a name, a photo and a price where the family's own shops list nothing.

The shop has about ten thousand foods, one to a page. They are read slowly at night, everyday ones first, and then again
in turn, so a price is at most a few weeks old and shows its day. All of it stays in this server's price cache."""
import json
import logging
import re
import sqlite3
import threading
import time

from .grocery_catalogue_page import HOST, read_page
from .grocery_nutrition import barcode
from .grocery_prices import RETRY, last_night, until_night
from .grocery_shelves import KINDS, SHELVES
from .grocery_sites import fetch_page, group_of, row

CHAIN, ORIGIN = "Auchan", "catalogue"
SITEMAPS = [f"{HOST}sitemaps/product-sitemap-{number}.xml" for number in (0, 1)]
PAUSE, NIGHT, DAY = 3, 800, 24 * 3600
LISTED, NOT_FOOD = 7 * DAY, 90 * DAY
log = logging.getLogger(__name__)

# The start of a category's address, the shelves its products may stand on, and the kind for whatever no group means. The first that fits counts.
PLACES = [(path, shelves.split(), kind) for path, shelves, kind in (line.split("|") for line in """
friss-elelmiszer/hus-felvagott-hal/friss-husok|meat|1121
friss-elelmiszer/hus-felvagott-hal/halkeszitmenyek|meat|1121
friss-elelmiszer/hus-felvagott-hal|meat|1102
friss-elelmiszer/zoldseg-gyumolcs/magvak|snacks|1109
friss-elelmiszer/zoldseg-gyumolcs/savanyusag|pantry|1115
friss-elelmiszer/zoldseg-gyumolcs/szaritott|pantry|1119
friss-elelmiszer/zoldseg-gyumolcs/gyumolcskeszitmeny|pantry|1115
friss-elelmiszer/zoldseg-gyumolcs|fruit vegetables|1101
friss-elelmiszer/tejtermek-tojas-sajt|dairy|1103
friss-elelmiszer/pekaruk-kenyerek-cukraszat|bakery|1104
friss-elelmiszer/keszetelek-hidegkonyha|pantry|1105
tudatos-taplalkozas/proteines-termekek/tejtermek|dairy|1103
tudatos-taplalkozas|pantry|1119
tartos-elelmiszer/sos-snackek|snacks|1109
tartos-elelmiszer/edesseg-csokolade-desszert|snacks|1108
tartos-elelmiszer/etelizesites-instant-alapok|pantry|1114
tartos-elelmiszer/alapveto-elelmiszerek/konzervek|pantry|1115
tartos-elelmiszer/alapveto-elelmiszerek|pantry|1119
tartos-elelmiszer/termekek-reggelire/croissant|bakery|1104
tartos-elelmiszer/termekek-reggelire|pantry|1116
tartos-elelmiszer/nemzetkozi-konyha|pantry|1114
italok/asvanyviz|drinks|1110
italok/sorok-cider|drinks|1111
italok/bor|drinks|1112
italok/pezsgo|drinks|1112
italok/szeszes-italok|drinks|1113
italok/meleg-italok|pantry|1119
fagyasztott-elelmiszer/fagyasztott-keszetel|frozen|1106
fagyasztott-elelmiszer|frozen|1107
""".strip().splitlines()) for kind in [int(kind)]]
# Words in an address of things nobody eats, so their pages are never asked for.
OTHER = re.compile(r"sampon|tusfurdo|mosog|mosoda|moso(?:szer|kapsz|por|gel)|oblit|dezodor|stift|fogkrem|fogkefe|szajviz|borotva|parfum|testapol|kremtus|szappan|hajfest|hajlakk|hajbalzsam|"
                   r"kondicional|kutya|macska|eledel|jutalomf|alom|madar|horcsog|pelenka|betet|tampon|torlokendo|tisztito|legfrissit|illat|gyertya|festek|ragaszto|jatek|lego|puzzle|tarsas|"
                   r"toll|ceruza|fuzet|szalveta|wc|papir|zsak|folia|izzo|kabel|telefon|monitor|serpenyo|labas|pohar-|bogre|tanyer|motorolaj|vitamin|etrend-kieg|tabletta|kapszula|dvd|"
                   r"noi-|ferfi-|gyerek|baby|bebi|tapszer|popsi|smink|korom|szempilla|riaszto|irto|felix|whiskas|pedigree|purina|sheba")
SIZED = re.compile(r"-\d+-?(?:g|kg|ml|l|cl|dl|db|dkg)\.p-\d+$")


def likely(address):
    """Whether a product's address reads like something to eat or drink: it ends in a size, and no word speaks against it."""
    name = address.rsplit("/", 1)[-1]
    return bool(SIZED.search(name)) and not name.startswith("-") and not OTHER.search(name)


def as_row(found):
    """A page's product as a row of the price cache, or None when it is nothing to eat."""
    place = next(((shelves, kind) for path, shelves, kind in PLACES if found["path"].startswith(path)), None)
    if not found["path"]:  # a page that names no category; its address already reads like food
        place = ["pantry"], 1999
    if not place:
        return None
    unit, pack = found["unit"], found["pack"]
    unit, pack = {"g": ("kg", pack / 1000), "ml": ("l", pack / 1000), "cl": ("l", pack / 100), "dl": ("l", pack / 10)}.get(unit, (unit, pack))
    if unit not in ("kg", "l"):
        unit = "db"
    price, was = found["price"], found["was"]
    if found["loose"] and unit == "kg":  # sold by weight: the price of a kilo
        price, was, pack = found["each"] or price, None, 1
    code = barcode(found["code"])
    return row(code or f"auchan-{found['sku']}", group_of(found["name"], *place, pack), found["name"], (round(pack, 5), unit), price, found["picture"], was, None, found["loose"] and unit == "kg")


class CatalogueReader:
    """Reads a part of the shop's pages every night. pages remembers when each was read and whether it was food."""

    def __init__(self, store, wanted, fetch=fetch_page, pause=PAUSE, night=NIGHT):
        self.store, self.wanted, self.fetch, self.pause, self.night = store, wanted, fetch, pause, night
        self.lock, self.thread = threading.Lock(), None
        with store.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS pages (url TEXT PRIMARY KEY, at INTEGER NOT NULL DEFAULT 0, food INTEGER NOT NULL DEFAULT 1)")

    def list_pages(self):
        """Once a week: the addresses of all products. One the shop no longer has is not asked for again."""
        if time.time() - self.store.fetched().get("catalogue pages", 0) < LISTED:
            return
        found = {url for sitemap in SITEMAPS for url in re.findall(r"<loc>\s*([^<\s]+)", self.fetch(sitemap)) if url.startswith(HOST) and likely(url)}
        if not found:
            raise ValueError("The shop listed no products")
        with self.store.lock, self.store.connect() as db:
            db.execute("DELETE FROM pages WHERE url NOT IN (SELECT value FROM json_each(?))", (json.dumps(sorted(found)),))
            db.executemany("INSERT OR IGNORE INTO pages (url) VALUES (?)", [(url,) for url in sorted(found)])
            db.execute("INSERT OR REPLACE INTO fetched VALUES ('catalogue pages', ?)", (int(time.time()),))

    def next_pages(self):
        with self.store.lock, self.store.connect() as db:
            return [url for url, in db.execute("SELECT url FROM pages WHERE food = 1 OR at < ? ORDER BY at, url LIMIT ?", (int(time.time()) - NOT_FOOD, self.night))]

    def keep(self, rows, pages):
        """Saves what was read: rows of the price cache, and {address: whether it was food}."""
        self.store.save_over(CHAIN, ORIGIN, [("", "", None, *entry) for entry in rows])
        with self.store.lock, self.store.connect() as db:
            db.executemany("INSERT OR REPLACE INTO pages VALUES (?, ?, ?)", [(url, int(time.time()), int(food)) for url, food in pages.items()])

    def run_once(self):
        """One night's pages. Three that fail in a row end it: the shop is down, has changed or has had enough."""
        self.list_pages()
        rows, pages, failed = [], {}, 0
        for url in self.next_pages():
            try:
                found = read_page(self.fetch(url))
                entry = found and as_row(found)
                failed = 0
            except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError) as error:
                entry = None
                if getattr(error, "code", None) not in (404, 410):
                    failed += 1
                    if failed == 3:
                        log.warning("Auchan's pages could not be read: %s", type(error).__name__)
                        break
                    continue
            pages[url] = bool(entry)
            rows += [entry] if entry else []
            if len(pages) % 25 == 0:
                self.keep(rows, pages)
                rows, pages = [], {}
            time.sleep(self.pause)
        self.keep(rows, pages)
        with self.store.lock, self.store.connect() as db:
            db.execute("INSERT OR REPLACE INTO fetched VALUES ('catalogue', ?)", (int(time.time()),))
        return failed < 3

    def start(self):
        with self.lock:
            if self.thread is None:
                self.thread = threading.Thread(target=self._loop, name="grocery-catalogue", daemon=True)
                self.thread.start()

    def _loop(self):
        while True:
            # After the prices of the night, which begin at one.
            time.sleep(max(60, last_night() + 2 * 3600 - time.time()))
            try:
                if self.wanted() and self.store.fetched().get("catalogue", 0) < last_night():
                    self.run_once()
            except (OSError, ValueError, sqlite3.Error):
                log.exception("Auchan's foods could not be read")
                time.sleep(6 * RETRY)
            time.sleep(min(RETRY, until_night() + 5))


assert {kind for *_, kind in PLACES} <= set(KINDS) and all(shelf in SHELVES for _, shelves, _ in PLACES for shelf in shelves)
