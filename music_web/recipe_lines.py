"""One ingredient line of a recipe as an amount, a thing to buy and a note for the cook (24 Dec 2026).

"1 közepes fej Vöröshagyma finomra vágva" is "1 fej", "vöröshagyma" and "közepes, finomra vágva": the shopping list and the
prices need the first two, the cook the third. The rules come from real pages of Hungarian and English recipe sites. What
they cannot split stays in the name, and the person sees every line before the recipe is saved."""
import re

from .groceries_aisles import fold

FRACTIONS = {"½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8", "⅕": "1/5"}
NUMBERS = {"fél": .5, "másfél": 1.5, "negyed": .25, "háromnegyed": .75, "egy": 1, "két": 2, "kettő": 2, "három": 3, "négy": 4, "öt": 5,
           "hat": 6, "nyolc": 8, "tíz": 10, "half": .5, "one": 1, "two": 2, "three": 3, "four": 4, "six": 6, "a": 1, "an": 1}

# How a unit is written on a page, and how the list writes it. Whole things need no unit: "2 db tojás" is 2 eggs.
UNITS = {
    "kg": "kg", "dkg": "dkg", "deka": "dkg", "g": "g", "gr": "g", "gramm": "g", "gram": "g", "grams": "g", "l": "l", "liter": "l", "litre": "l", "litres": "l",
    "dl": "dl", "deci": "dl", "cl": "cl", "ml": "ml", "cm": "cm", "ek": "ek", "evőkanál": "ek", "evőkanálnyi": "ek", "tk": "tk", "teáskanál": "tk",
    "teáskanálnyi": "tk", "kk": "kk", "kávéskanál": "kk", "mk": "mk", "mokkáskanál": "mk", "csipet": "csipet", "csipetnyi": "csipet", "késhegynyi": "késhegynyi",
    "csepp": "csepp", "db": "", "darab": "", "csomag": "csomag", "csom": "csomag", "cs": "csomag", "fej": "fej", "szál": "szál", "csokor": "csokor",
    "gerezd": "gerezd", "szelet": "szelet", "szem": "szem", "ág": "ág", "rúd": "rúd", "bögre": "bögre", "csésze": "csésze", "csészényi": "csésze", "kocka": "kocka", "pohár": "pohár", "doboz": "doboz",
    "konzerv": "konzerv", "üveg": "üveg", "tasak": "tasak", "zacskó": "zacskó", "tábla": "tábla", "marék": "marék", "maréknyi": "marék", "levél": "levél",
    "tbsp": "tbsp", "tablespoon": "tbsp", "tablespoons": "tbsp", "tsp": "tsp", "teaspoon": "tsp", "teaspoons": "tsp", "packet": "pack", "packets": "pack",
    "oz": "oz", "ounce": "oz", "ounces": "oz", "lb": "lb", "lbs": "lb", "pound": "lb", "pounds": "lb",
}
# English units that change with the number: 1 clove, 2 cloves.
COUNTED = {"cup": "cups", "clove": "cloves", "bunch": "bunches", "sprig": "sprigs", "slice": "slices", "rasher": "rashers", "tin": "tins", "can": "cans",
           "jar": "jars", "handful": "handfuls", "pinch": "pinches", "knob": "knobs", "splash": "splashes", "stick": "sticks", "piece": "pieces", "head": "heads",
           "stalk": "stalks", "nest": "nests", "square": "squares", "pack": "packs"}
UNITS.update({word: one for one, many in COUNTED.items() for word in (one, many)})
TINS = {"tin", "tins", "can", "cans"}
WRAPS = {"pouch", "pouches", "bag", "bags", "ball", "balls", "block", "blocks", "sheet", "sheets", "pack", "packs", "packet", "packets", "jar", "jars", "tub", "tubs"}
SIZES = {"kis", "kisebb", "kicsi", "közepes", "nagy", "nagyobb", "apró", "púpozott", "csapott", "vékony", "vastag", "méretű", "jó", "small", "medium",
         "medium-sized", "large", "big", "heaped", "level", "generous", "thumb-sized", "m-es", "l-es", "s-es"}
ABOUT = re.compile(r"^(?:kb\.?|körülbelül|nagyjából|ca\.?|about|approx\.?|approximately|roughly)\s+", re.I)
OPTIONAL = re.compile(r"\s*[(,]?\s*\b(opcionális|elhagyható|optional)\b\s*\)?\s*:?\s*", re.I)
TASTE = re.compile(r"[\s,(]*\b(ízlés sze\w+|tetszés szerint|to taste)\b\)?\s*", re.I)

# Words that turn a name into a kind of its own when they stand behind it on some pages: "Dió darált" is ground walnuts.
FIRST = {"darált", "fagyasztott", "füstölt", "szárított", "aszalt", "őrölt"}
AFTER = {"hideg", "meleg", "langyos", "puha", "lágy", "szobahőmérsékletű", "olvasztott", "reszelt", "vágott", "szeletelt", "aprított", "tisztított", "főtt",
         "egész", "friss", "kimagozott", "pucolt", "hámozott", "kockázott", "csíkozott", "héjában", "héjastul"}
MANNER = re.compile(r"(?:ra|re|ba|be|ból|ből|val|vel|an|en|on|ön|ül)$")
WITHOUT_VA = {"szilva", "oliva", "guava", "malva", "cassava", "olive", "chive", "endive", "clove", "leave", "above", "have", "preserve"}
PREPARED = {"finely", "thinly", "roughly", "coarsely", "lightly", "chopped", "sliced", "crushed", "grated", "drained", "rinsed", "peeled", "juiced", "zested", "halved",
            "quartered", "deseeded", "seeded", "shredded", "snipped", "trimmed", "diced", "minced", "beaten", "melted", "softened", "cut", "torn", "picked", "destoned",
            "cubed", "crumbled", "deveined", "stoned", "separated", "removed"}
FILLER = {"and", "into", "in", "to", "the", "then", "lengthways", "chunks", "strips", "wedges", "cubes", "rings", "halves", "matchsticks", "thin", "thick",
          "bite-sized", "small", "large", "very", "freshly", "leaves", "stalks"}
KINDS = {"skinless", "boneless", "ripe", "fresh", "large", "small", "free-range", "lean", "salted", "roasted", "dried", "mild", "hot", "raw", "cooked", "good-quality",
         "skinless and boneless", "unsalted", "low-fat", "bor nelkuli", "csont nelkuli", "bor es csont nelkuli", "boros", "friss", "erett", "fustolt", "szaritott",
         "fagyasztott", "hideg", "puha", "nyers", "fott", "sotlan", "cukrozatlan"}
HU_TAIL = re.compile(r"\s+(az?\s+(?:\S+\s+){0,3}\S+(?:hoz|hez|höz|ra|re|ba|be)|\S{3,}(?:áshoz|éshez)|amennyi\s.+|(?:kb\.?\s+)?(?:fél|egy|\d+)\s+(?:csomag|doboz|üveg|fej|szál))$")
EN_TAIL = re.compile(r"\s+((?:to serve|for (?:\w+ ){0,2}\w+ing\b|for the |plus |any |from |such as |you |we ).*)$")
OR = re.compile(r"\s+((?:és/vagy|vagy|and/or|or)\s.+)$")


def number_text(value):
    """0.5 as people write it: 1/2; 1.5 stays 1.5."""
    for text in ("1/2", "1/4", "3/4", "1/3", "2/3", "1/8"):
        top, bottom = text.split("/")
        if abs(value - int(top) / int(bottom)) < .01:
            return text
    return str(int(value)) if value == int(value) else f"{value:.2f}".rstrip("0")


NUMBER = r"\d+\s+\d/\d+|\d+/\d+|\d+(?:[.,]\d+)?"


def amount_text(value, unit):
    return f"{number_text(value)} {COUNTED.get(unit, unit) if value > 1 else unit}".strip()


def value_of(text):
    parts = text.split()
    total = 0
    for part in parts:
        if "/" in part:
            top, bottom = part.split("/")
            total += int(top) / int(bottom) if int(bottom) else 0
        else:
            total += float(part.replace(",", "."))
    return total


def take_number(text):
    """(value or None, the rest). A range counts as its upper end: whoever shops for "2-3 cloves" needs three."""
    text = re.sub(r"^an? (?=\d)", "", ABOUT.sub("", text))
    if match := re.match(rf"({NUMBER})(?:\s*(?:-|to\b|vagy\b)\s*({NUMBER}))?\s*", text):
        value, rest = value_of(match[2] or match[1]), text[match.end():]
        if half := re.match(r"(fél|negyed)\s+", rest):  # "1 fél citrom"
            value, rest = value * NUMBERS[half[1]], rest[half.end():]
        return value, re.sub(r"^(?:x\s+)?(?:(?:of\s+)?an?\s+)?", "", rest)  # "½ a bunch", "¼ of a cabbage", "6 x eggs"
    word = re.match(r"([^\W\d]+)\s+", text)
    if word and word[1].lower() in NUMBERS:
        rest = text[word.end():]
        if word[1].lower() in ("a", "an") and re.match(r"(?:few|little|couple)\b", rest):
            return None, re.sub(r"^(?:few|little|couple)(?:\s+of)?\s+", "", rest)
        return NUMBERS[word[1].lower()], re.sub(r"^an?\s+", "", rest)
    return None, text


def take_sizes(text):
    found = []
    while (word := re.match(r"([^\s,]+)\s+", text)) and word[1].lower() in SIZES:
        found.append(word[1].lower())
        text = text[word.end():]
    return found, text


def take_unit(text):
    """(unit as the list writes it or None, the rest)"""
    word = re.match(r"([^\W\d]+)(\.?)(?=\s|$)\s*", text)
    if word and word[1].lower() in UNITS and len(text) > word.end():
        return word[1].lower(), re.sub(r"^(?:of|an?)\s+(?:an?\s+)?", "", text[word.end():])
    return None, text


def split_prepared(name):
    """Takes off how a thing is prepared when that stands behind it: "sárgarépa karikázva", "shallot finely chopped"."""
    words = name.split()
    for index, word in enumerate(words):
        low = fold(word).strip(",")
        if index and low.endswith(("va", "ve")) and len(low) > 4 and low not in WITHOUT_VA:
            start = index
            while start > 1 and (MANNER.search(words[start - 1].lower()) or words[start - 1].lower() in SIZES | set(UNITS) or words[start - 1][0].isdigit()):
                start -= 1
            return " ".join(words[:start]), " ".join(words[start:])
    for index in range(1, len(words)):
        tail = [word.lower().strip(",") for word in words[index:]]
        if tail[0] in PREPARED | {"freshly"} or tail[0].isdigit() and len(tail) > 1:
            if any(word in PREPARED for word in tail) and all(word in PREPARED | FILLER or word.isdigit() for word in tail):
                return " ".join(words[:index]), " ".join(words[index:])
    last = words[-1].lower() if len(words) > 1 else ""
    if last in FIRST:
        return " ".join([last] + words[:-1]), ""
    if last in AFTER:
        start = len(words) - 1
        while start > 1 and (MANNER.search(words[start - 1].lower()) or words[start - 1].lower() in AFTER):
            start -= 1
        return " ".join(words[:start]), " ".join(words[start:])
    return name, ""


def split_name(text):
    """(name, [notes]) of what is left after the amount."""
    notes = []
    while bracket := re.search(r"\s*\(+\s*,?\s*([^()]*(?:\([^()]*\)[^()]*)*)\)+\s*", text):
        if inner := bracket[1].strip(" ,"):
            notes.append(inner)
        text = (text[:bracket.start()] + " " + text[bracket.end():]).strip()
    head, comma, tail = text.partition(", ")
    while comma and fold(head) in KINDS:
        more, comma, tail = tail.partition(", ")
        head = f"{head}, {more}"
    if comma:
        text, notes = head, [tail.strip()] + notes
    for pattern in (OR, HU_TAIL, EN_TAIL):
        # "fresh or frozen peas" and "veg or chicken stock" say their noun at the end.
        if (match := pattern.search(text)) and not (pattern is OR and (fold(text[:match.start()]) in KINDS or text.endswith(" stock"))):
            text, notes = text[:match.start()], [match[1]] + notes
    if " + " in text:
        text, _, more = text.partition(" + ")
        notes = ["+ " + more] + notes
    text = re.sub(r"^each (?:of )?", "", text, flags=re.I)
    if match := re.fullmatch(r"([^\W\d]{3,}(?: [^\W\d]{3,})?)/([^\W\d]{3,})", text):
        text, notes = match[1], [f"{'or' if text.isascii() else 'vagy'} {match[2]}"] + notes
    name, prepared = split_prepared(text.strip(" ,.;:"))
    # What is bought for "1 citromból nyert citromhéj" or "a citrom reszelt héja" is the lemon.
    if match := re.match(r"(\S+)(?:ból|ből) nyert (.+)$", name, re.I):
        stem = match[1]
        name, prepared = {"á": stem[:-1] + "a", "é": stem[:-1] + "e"}.get(stem[-1], stem), match[2]
    elif match := re.match(r"(citrom|narancs|lime|grapefruit|mandarin)\s+((?:\S+\s+)?(?:héja|leve))$", name, re.I):
        name, prepared = match[1], match[2]
    return name.strip(" ,.;:-+"), [note for note in [prepared] + notes if note]


def clip(text, limit):
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0].rstrip(" ,;")


def heading(text):
    """A line that names a part of the dish: "MARINADE", "A töltelékhez:"."""
    plain = re.sub(r"\(.*?\)", "", text).strip()
    return not plain or not re.search(r"\d", plain) and (plain.endswith(":") or len(plain) > 3 and plain.isupper())


def read_line(text):
    """The ingredients on one line, as [{name, amount, note}]: usually one, two for "salt and pepper", none for a heading."""
    text = re.sub(r"\s+", " ", re.sub("[%s]" % "".join(FRACTIONS), lambda found: " " + FRACTIONS[found[0]], text)).strip(" •*-·")
    text = text.replace("–", "-").replace("—", "-").replace("×", "x").replace(" ,", ",")
    if heading(text):
        return []
    notes = []
    for pattern in (OPTIONAL, TASTE):
        if match := pattern.search(text):
            notes.append(match[1].lower())
            text = (text[:match.start()] + " " + text[match.end():]).strip()
    if pair := re.fullmatch(r"(?:(?:a )?(?:pinch|csipet) (?:of )?)?((?:tengeri |sea )?(?:só|salt))\s*(?:és|,|and|&)\s*((?:\S+ ){0,3}(?:bors|pepper))", text, re.I):
        return [{"name": name, "amount": "", "note": ", ".join(notes)} for name in pair.groups()]
    amount, sizes = "", []
    # "2 x 400g tins of tomatoes": two tins; "1 x 150g chicken breast": 150 g.
    if packs := re.match(rf"(?:({NUMBER})\s*x\s*)?({NUMBER})\s*(kg|g|ml|l|dl|dkg)\s+(?:({'|'.join(sorted(TINS | WRAPS, key=len, reverse=True))})\b\s*(?:of\s+)?)?", text, re.I):
        count, size, unit, wrap = value_of(packs[1] or "1"), value_of(packs[2]), packs[3].lower(), (packs[4] or "").lower()
        if packs[1] or wrap:
            text = text[packs.end():]
            if wrap in TINS:
                amount = amount_text(count, "tin")
                notes.insert(0, f"{number_text(size)} {unit}" + (" each" if count > 1 else ""))
            else:
                amount = f"{number_text(count * size)} {unit}"
    if not amount:
        value, text = take_number(text)
        sizes, text = take_sizes(text)
        unit, text = take_unit(text)
        more, text = take_sizes(text)
        sizes += more
        text = re.sub(r"^/\s*\d+(?:[.,]\d+)?\s*(?:lbs?|oz)\s+", "", text)  # "500 g / 1 lb"
        text = re.sub(r"^(?:piece|knob|chunk|length) of ", "", text) if unit else text  # "a 4 cm piece of ginger"
        shown = UNITS.get(unit, "") if unit else ""
        if value and shown in ("oz", "lb"):
            value, shown = round(value * (28.35 if shown == "oz" else 453.6) / 5) * 5, "g"
        if not value and not unit and (behind := re.fullmatch(rf"([^\d,()]{{2,}}?)\s*[:-]?\s+({NUMBER})\s*([^\W\d]*)\.?", text)) and (
                not behind[3] or behind[3].lower() in UNITS):  # "liszt: 50 dkg"
            text, value, shown = behind[1], value_of(behind[2]), UNITS.get(behind[3].lower(), "")
        amount = amount_text(value, shown) if value else ("" if unit is None or value == 0 else amount_text(1, shown))
    text = re.sub(r"^(?:kevés|némi|some)\s+", lambda found: notes.append(found[0].strip()) or "", text)
    name, more = split_name(text)
    if cloves := re.fullmatch(r"(garlic) cloves?", name, re.I):  # "6 garlic cloves" are six cloves of garlic
        name, amount = cloves[1], amount_text(value_of(amount), "clove") if re.fullmatch(NUMBER, amount) else amount
    if not name:
        return []
    note = ", ".join(dict.fromkeys([" ".join(sizes)] * bool(sizes) + more + notes)).replace(" ,", ",")
    return [{"name": clip(name, 80), "amount": clip(amount, 30), "note": clip(note, 80)}]


def read_lines(lines):
    """Every ingredient of a page. A site that starts each name with a capital ("20 dkg Liszt") gets them written small."""
    found = [entry for line in lines for entry in read_line(line)]
    capitals = sum(1 for entry in found if entry["name"][:1].isupper())
    if capitals * 2 > len(found):
        for entry in found:
            for part in ("name", "note"):
                if not entry[part][:2].isupper():
                    entry[part] = entry[part][:1].lower() + entry[part][1:]
    return found[:60]
