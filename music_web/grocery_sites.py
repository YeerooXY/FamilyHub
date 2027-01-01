"""What Lidl and Penny show on their own websites (28 Dec 2026): products the price tracker does not list, offers with
their days, and the prices with a loyalty card.

A night's reading takes the category pages only, about fifteen for each shop, one page every ten seconds with the two
shops in turn. Prices are for this household's own list; the pages name themselves in the request like the tracker's."""
import html
import json
import logging
import re
import sqlite3
import threading
import time
import zlib
from urllib.request import Request, urlopen

from .groceries_aisles import fold
from .grocery_catalogue_page import PICTURES as AUCHAN
from .grocery_groups import guess_group
from .grocery_price_store import day_of
from .grocery_prices import RETRY, is_loose, last_night, tidy, until_night
from .grocery_shelves import KINDS, SHELVES

PAUSE, LIMIT, PAGES = 10, 32 * 1024 * 1024, 4  # Auchan's list of products passed 9 MB on 29 Dec 2026
LIDL, PENNY = "https://www.lidl.hu/h/", "https://www.penny.hu/category/"
PHOTOS = ("https://www.lidl.hu/assets/", "https://images.cdn.europe-west1.gcp.commercetools.com/", AUCHAN)
log = logging.getLogger(__name__)

# Page, the shelves its products may stand on, and the kind for whatever no group means.
PLACES = {
    "Lidl": [(f"{LIDL}{page}", shelves.split(), kind) for page, shelves, kind in (
        ("alkoholos-italok/h10096268", "drinks", 1113), ("gyumolcs-es-zoldseg/h10071012", "fruit vegetables", 1101), ("sajtok-tejtermekek-es-tojas/h10095761", "dairy", 1103), ("husok/h10095752", "meat", 1102),
        ("pekaruk/h10096086", "bakery", 1104), ("tartos-elelmiszerek/h10096095", "pantry", 1119), ("fagyasztott-termekek/h10071049", "frozen", 1106),
        ("italok/h10071022", "drinks", 1110), ("keszetelek/h10071020", "pantry", 1105), ("edesseg-es-ragcsalnivalo/h10096205", "snacks", 1108),
        ("olajok-izesitok-es-szoszok/h10096110", "pantry", 1114), ("gabonapelyhek-es-eheto-kremek/h10096153", "pantry", 1116),
        ("tea-kave-es-kakao/h10071683", "pantry", 1119), ("hal-es-tenger-gyumolcsei/h10071050", "meat", 1121))],
    "Penny": [(f"{PENNY}{page}", shelves.split(), kind) for page, shelves, kind in (
        ("zoeldseg-gyuemoelcs-3476", "fruit vegetables", 1101), ("tejtermekek-sajtok-3475", "dairy", 1103), ("friss-husok-felvagottak-3474", "meat", 1102), ("pekaru-3505", "bakery", 1104), ("suetesi-es-fozesi-alapanyagok-3480", "pantry", 1119),
        ("fagyasztott-termekek-3504", "frozen", 1107), ("ueditok-italok-3482", "drinks", 1110), ("keszetelek-3503", "pantry", 1105), ("edessegek-sos-ropogtatnivalok-3481", "snacks", 1108), ("konzervek-befottek-3483", "pantry", 1115),
        ("tisztitoszerek-3478", "household", 1118), ("testapolas-es-higienia-3477", "household care", 1120), ("allateledelek-3502", "household", 1117), ("alkoholos-italok-3501", "drinks", 1112))],
}
# Kinds told by a word anywhere in the name, on the pages of these shelves only. The first that fits counts.
TOLD = [(shelf, re.compile(words), kind) for shelf, words, kind in (
    ("snacks", r"chips|snack|perec|mogyoro|pisztacia|kesudio|kreker|popcorn|palcika|pringles|cheetos|tacco|nachos|bake rolls|grissini|ropi|harapnivalo|sajtos rud|partymix|big pep", 1109),
    ("snacks", r"gabona|zabkasa|muzli", 1116), ("snacks", r"pizza|hot-?dog", 1106),
    ("drinks", r"\bsor\b|cider|\bipa\b|\bbrew|blanc\b(?!.*bor)|quadrupel", 1111), ("drinks", r"\bbor\b|feherbor|vorosbor|pezsgo(?!.*gyerek)|prosecco|secco|frizz|boralapu|extra dry|spritz", 1112),
    ("drinks", r"vodka|whisk|\bgin\b|likor|rum\b|tatratea|jager|metaxa|szeszesital|koktel|konyak|brandy|palinka", 1113), ("drinks", r"nescafe|kave", 1119),
    ("household", r"mosogatoszer", 134), ("household", r"mosogel", 131), ("household", r"mosopor", 130), ("household", r"mosokapszula", 132),
    ("household", r"^(?!.*illatgyongy).*oblito|\bobl\b", 133), ("household", r"papirtorlo", 127), ("household", r"papirzsebkendo", 128),
    ("household", r"^(?!.*nedves).*toalettpapir", 126), ("household", r"quantum.*kapszula|mosogatotabletta", 135), ("care", r"tusfurdo", 143), ("care", r"sampon", 141),
    ("meat", r"^friss (sertes)?lapocka|dagado|csulok|csirkemaj|combfile|malac|tatarbeef|hamburgerpogacsa|oldalas|disznotoros|back bacon", 1121),
    ("frozen", r"csirke|husp|sertes|cordon|zoldseg|fozelek|karfiol|soska|edamame|burgonya", 1107),
    ("vegetables", r"datolya|aszalt|fuge", 1119))]
# Names of the shops' own that mean a group although it calls it otherwise.
ALSO = {fold(name): group for name, group in {
    "sertés darálthús": 85, "sertésvirsli": 23, "baromfi párizsi": 24, "sertéssonka": 27, "uzsonna sonka": 27, "sertés zsír": 22, "napraforgó étolaj": 51, "spaghetti tészta": 50,
    "penne tészta": 50, "zsírszegény tehéntúró": 9, "gouda szeletelt sajt": 109, "edami szeletelt sajt": 110, "bio zabital": 68, "bio mandulaital": 68, "bio rizsital": 68, "növényi ital": 68,
    "kesudióital": 68, "kókuszital": 68, "szénsavmentes ásványvíz": 67, "szeletelt fehér kenyér": 46, "sütőmargarin": 63, "sertéstarja": 119, "lucas körte": 29, "red jonaprince alma": 28,
    "crimson snow piros alma": 28, "fürtös koktélparadicsom": 34, "bio narancs": 33, "császárzs.": 94, "trappista sajt": 105, "original margarin": 11, "light margarin": 11, "datolya-paradicsom": 34, "tisztított vaj": 1103}.items()}
# Penny writes everything in capitals, so its makers have to be known to be left out. Lidl's stand in capitals before the name.
MAKERS = re.compile(r"^(?:penny to go|penny|sissy|karat|dardas|pick|mecom|kometa|master royal|master|roberto|barilla|gustile|zoldsegeskert|food for future|flora|delma|czifra|kedvenc hentese|"
                    r"milkeria|emese|nadudvari|wippy|kaiser)\s+")


def fetch_page(url):
    request = Request(url, headers={"User-Agent": "price-list-reader/1.0", "Accept": "text/html", "Accept-Language": "hu", "Accept-Encoding": "gzip"})
    with urlopen(request, timeout=30) as answer:
        data = answer.read(LIMIT + 1)
        if answer.headers.get("Content-Encoding", "").lower() == "gzip" and len(data) <= LIMIT:
            unpack = zlib.decompressobj(16 + zlib.MAX_WBITS)
            try:
                data = unpack.decompress(data, LIMIT + 1)
            except zlib.error as error:
                raise ValueError("The page could not be unpacked") from error
            if len(data) <= LIMIT and not unpack.eof:
                raise ValueError("The page is incomplete")
    if len(data) > LIMIT:
        raise ValueError("The page is too large")
    return data.decode("utf-8", "replace")


RAW = {*range(15, 22), 64, 85, 86, 87, 118, 119}  # under 300 g the same name means slices to eat cold


def group_of(name, shelves, kind, pack=1, hint=""):
    """The product group a name means as a whole, else the kind of its page. A wrong group would give the shopping list a
    wrong price, so a name with a word too many ("smoked cheese") stands with the page's other products."""
    allowed = {group for shelf in shelves for group in SHELVES[shelf][1]}
    folded = " ".join(fold(name).split())
    for text in (folded, MAKERS.sub("", folded)):
        group = ALSO.get(text) or getattr(guess_group(text), "id", None)
        if (group in allowed or text in ALSO) and not (group in RAW and pack < .3):
            return group
    return next((other for shelf, words, other in TOLD if shelf in shelves and words.search(f"{folded} {fold(hint)}")), kind)


def measure(text):
    """(amount, unit) of "750g / csomag", "2 x 125 g", "/kg", or None. Loose goods are one kilo or one piece."""
    text = fold(text or "").replace(",", ".")
    if found := re.search(r"(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(?:/\s*\d+(?:\.\d+)?\s*)?(kg|dkg|g|l|ml|cl|dl)\b", text):
        size, unit = float(found[2]) * int(found[1] or 1), found[3]
        scale = {"kg": 1, "dkg": .01, "g": .001, "l": 1, "dl": .1, "cl": .01, "ml": .001}[unit]
        return (round(size * scale, 5), "kg" if unit.endswith("g") else "l") if size > 0 else None
    if found := re.search(r"/\s*(kg|db|l)\b", text):
        return 1, found[1]
    return None


def row(id, category, name, size, price, picture, was, card, loose):
    """One product as a row of the price cache."""
    pack, unit = size
    text = tidy(name)
    return (id, category, text, fold(text), pack, unit, int(loose), price, round(price / pack, 2), picture if (picture or "").startswith(PHOTOS) else "",
            was if was and was > price else None, card if card and card < price else None)


def read_lidl(text, shelves, kind):
    """[(first day, last day, row)] of one of Lidl's category pages."""
    found = []
    for data in re.findall(r'data-grid-data="([^"]*)"', text):
        item = json.loads(html.unescape(data))
        price, plus = item["price"], (item.get("lidlPlus") or [{}])[0].get("price") or {}
        amount, usual = price.get("price"), price.get("oldPrice") or (price.get("discount") or {}).get("deletedPrice")
        # The size stands with either price: "/kg" beside Lidl Plus is the size of the usual price too.
        size = measure((price.get("packaging") or plus.get("packaging") or {}).get("text")) or (1, "db")
        full = " ".join(item["fullTitle"].split())
        words = full.split()
        while len(words) > 1 and words[0].upper() == words[0] and any(letter.isalpha() for letter in words[0]) or words and words[0] in ("&", "'", "-") and len(words) > 1:
            words.pop(0)  # its maker
        if not amount or amount <= 0:
            continue
        group = group_of(" ".join(words), shelves, kind, size[0], str(item["keyfacts"].get("wonCategoryPrimary") or "").split("/")[-1])
        id = f"lidl-{item['nat']}" if item.get("nat") else f"lidl-i{item['itemId']}"
        said = (price.get("packaging") or plus.get("packaging") or {}).get("text") or ""
        found.append((day_of(item["storeStartDate"]) if item.get("storeStartDate") else "", day_of(item["storeEndDate"]) if item.get("storeEndDate") else "",
                      row(id, group, title(full.replace("Édes-burgonya", "Édesburgonya")), size, amount, item.get("image"), usual, plus.get("price"), size == (1, "kg") and said.strip().startswith("/"))))
    return found


def title(name):
    """"LET'S HAVE A PARTY! Snack mix" is "Let's Have A Party! Snack mix"; a short name alone, TUC, stays."""
    words = name.split()
    maker = next((place for place, word in enumerate(words) if word.upper() != word), len(words))
    return " ".join([word.capitalize() if maker > 1 or len(word) > 3 else word for word in words[:maker]] + words[maker:])


def _plain(data, place, depth=0):
    """A value of the page's data, where every number inside an object or a list is the place of another value."""
    value = data[place] if type(place) is int and 0 <= place < len(data) else place
    if depth > 7:
        return None
    if isinstance(value, dict):
        return {key: _plain(data, other, depth + 1) for key, other in value.items()}
    if isinstance(value, list):
        if value and value[0] in ("Reactive", "ShallowReactive", "Ref"):
            return _plain(data, value[1], depth)
        return [_plain(data, other, depth + 1) for other in value]
    return value


def read_penny(text, shelves, kind):
    """[(first day, last day, row)] of one of Penny's category pages. Its prices are in hundredths of a forint."""
    data = json.loads(re.search(r'<script[^>]*id="__NUXT_DATA__"[^>]*>(.*?)</script>', text, re.S)[1])
    found, units = [], {"gr": (.001, "kg"), "kg": (1, "kg"), "lt": (1, "l"), "ml": (.001, "l"), "st": (1, "db"), "pk": (1, "db")}
    for place, value in enumerate(data):
        if not isinstance(value, dict) or "sku" not in value or "price" not in value:
            continue
        item = _plain(data, place)
        price = item["price"]
        regular, usual = price["regular"], (price.get("standard") or {}).get("value") or price.get("crossed")
        if (regular.get("promotionQuantity") or 0) > 1:  # a price for two or more of it: one costs the usual
            regular, usual = {"value": usual}, None
        scale, unit = units.get(item["volumeLabelKey"], (1, "db"))
        pack = round(float(str(item["amount"]).replace(",", ".")) * scale, 5)
        if not regular.get("value") or pack <= 0:
            continue
        name = re.sub(r"\s*(?:\+\s*50\s*ft\s*bet[eé]td[ií]j|\bDRS\b)\s*", "", " ".join(item["name"].split()), flags=re.I)
        group = group_of(name, shelves, kind, pack)
        loose = bool(item.get("weightArticle"))
        found.append((price.get("validityStart") or "", price.get("validityEnd") or "",
                      row("penny-" + item["sku"].split("-")[-1], group, name, (pack, unit), regular["value"] / 100, (item.get("images") or [""])[0], usual and usual / 100,
                          (price.get("loyalty") or {}).get("value", 0) / 100, loose)))
    return found


READERS = {"Lidl": read_lidl, "Penny": read_penny}


def _words(name):
    return {word for word in re.split(r"[^a-z0-9%]+", re.sub(r"\d+(?:[.,]\d+)?\s?(?:kg|dkg|g|l|ml|cl|dl|db)\b", "", fold(name))) if len(word) > 1}


def join(found, tracked):
    """The site's rows with the tracker's id, group, name and photo where both list the same product: by the shop's own
    number, or by the same size, a price in common and one name holding every word of the other."""
    by_id, by_size = {product["id"]: product for product in tracked}, {}
    for product in tracked:
        by_size.setdefault((round(product["pack"], 3), product["unit"]), []).append((product, _words(product["name"])))
    rows, seen = [], set()
    for start, stop, entry in found:
        id, _, name, _, pack, unit, loose, price, unit_price, picture, was, card = entry
        if (name, pack, price, start) in seen:
            continue  # flavours the site lists one by one under one name
        seen.add((name, pack, price, start))
        same = by_id.get(id)
        if not same:
            words = _words(name)
            like = [product for product, others in by_size.get((round(pack, 3), unit), []) if min(len(words), len(others)) > 1 and (words <= others or others <= words)
                    and {price, was} & {product["price"], product["was"]} - {None}]
            same = like[0] if len(like) == 1 else None
        if same and same["unit"] == unit and abs(same["pack"] - pack) < .02 * pack:
            entry = (same["id"], same["category"], same["name"], same["search"], pack, unit, same["loose"], price, unit_price, same["picture"] or picture, was, card)
        elif same:
            entry = (f"{id}-{pack:g}", *entry[1:])  # the tracker counts it in another size, so the two prices do not compare
        rows.append((start, stop, None, *entry))
    return rows


class SiteReader:
    """Reads the shops' sites once a night, for the chains the family has a shop of."""

    def __init__(self, store, chains, fetch=fetch_page, pause=PAUSE):
        self.store, self.chains, self.fetch, self.pause = store, chains, fetch, pause
        self.lock, self.thread, self.wake = threading.Lock(), None, threading.Event()

    def due(self):
        fetched, night = self.store.fetched(), last_night()
        return [chain for chain in PLACES if chain in self.chains() and fetched.get(f"site {chain}", 0) < night]

    def run_once(self):
        """One page of each shop in turn. A page that cannot be read leaves its products as they were."""
        waiting = {chain: [(url, shelves, kind, 1) for url, shelves, kind in PLACES[chain]] for chain in self.due()}
        found, missed = {chain: {} for chain in waiting}, dict.fromkeys(waiting, 0)
        while any(waiting.values()):
            for chain, pages in waiting.items():
                if not pages:
                    continue
                url, shelves, kind, number = pages.pop(0)
                try:
                    rows = READERS[chain](self.fetch(url if number == 1 else f"{url}?page={number}"), shelves, kind)
                except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError):
                    log.exception("A page of %s could not be read", chain)
                    missed[chain] += 1
                    if missed[chain] == 3:
                        pages.clear()  # the site is down, has changed or has had enough: leave it alone until later
                else:
                    fresh = [entry for entry in rows if (entry[2][0], entry[0]) not in found[chain]]
                    for entry in fresh:
                        found[chain][entry[2][0], entry[0]] = entry
                    if chain == "Penny" and len(rows) >= 48 and fresh and number < PAGES:
                        pages.insert(0, (url, shelves, kind, number + 1))
                time.sleep(self.pause)
        for chain, rows in found.items():
            if rows and missed[chain] < 3:
                self.store.save_over(chain, "site", join(rows.values(), self.store.tracked(chain)))
            elif not rows:
                log.warning("%s showed no products", chain)
        return not any(missed.values())

    def start(self):
        with self.lock:
            if self.thread is None:
                self.thread = threading.Thread(target=self._loop, name="grocery-sites", daemon=True)
                self.thread.start()
        self.wake.set()

    def _loop(self):
        time.sleep(self.pause)  # the tracker's reading begins first
        while True:
            self.wake.clear()
            tried = self.due()
            try:
                self.run_once()
            except (OSError, ValueError, sqlite3.Error):
                log.exception("The shops' sites could not be read")
            # A shop that failed is asked again after three hours, not every half hour.
            time.sleep(6 * RETRY if tried and self.due() else 0)
            self.wake.wait(min(RETRY, until_night() + 1200))


assert set(kind for places in PLACES.values() for *_, kind in places) <= set(KINDS)
