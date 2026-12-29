"""Shop aisles for grocery items and amount arithmetic (17 Dec 2026).

Items sort themselves into an aisle from English and Hungarian keywords; a move made by hand is remembered by the store
and wins over these keywords. Amounts such as "500 g" and "1 kg" add up when their units agree; scaling a recipe to
more portions multiplies them."""
import re
import unicodedata

AISLES = ("produce", "meat", "dairy", "bakery", "pantry", "frozen", "drinks", "household", "other")

KEYWORDS = {
    "produce": "apple alma banana banan orange narancs lemon citrom lime grape szolo pear korte peach barack plum szilva cherry cseresznye "
               "meggy strawberr eper raspberr malna blueberr afonya melon dinnye kiwi mango pineapple ananasz avocado avokado tomato paradicsom "
               "potato krumpli burgonya onion hagyma garlic fokhagyma carrot repa sargarepa celery zeller pepper paprika cucumber uborka "
               "lettuce salata spinach spenot cabbage kaposzta broccoli brokkoli cauliflower karfiol zucchini cukkini squash tok pumpkin "
               "mushroom gomba bean bab pea borso corn kukorica leek poreehagyma radish retek herb parsley petrezselyem dill kapor basil "
               "bazsalikom ginger gyomber fruit gyumolcs vegetable zoldseg sweetcorn voroshagyma lilahagyma zoldpaprika jegsalata sutotok",
    "meat": "chicken csirke turkey pulyka beef marha pork sertes diszno ham sonka bacon szalonna sausage kolbasz virsli salami szalami "
            "mince darált daralt hus meat fish hal salmon lazac tuna tonhal shrimp garnela steak frankfurter catfish harcsa",
    "dairy": "eggs fozotejszin milk tej butter vaj cheese sajt trappista mozzarella parmesan feta yogurt yoghurt joghurt kefir cream tejszin tejfol "
             "turo cottage egg tojas margarin",
    "bakery": "bread kenyer roll zsemle kifli bagel baguette bun pogacsa croissant kalacs cake torta sutemeny muffin tortilla pita",
    "pantry": "rice rizs pasta teszta spaghetti spagetti flour liszt sugar cukor salt so oil olaj vinegar ecet honey mez jam lekvar "
              "cereal muzli zabpehely oat cracker keksz chocolate csoki csokolade coffee kave tea spice fuszer sauce szosz ketchup "
              "mustard mustar mayo majonez canned konzerv lentil lencse chickpea csicseriborso nut dio mogyoro yeast eleszto "
              "baking soda szodabikarbona cocoa kakao oats peanut foldimogyoro cinnamon fahej curry chilli chili orolt pirospaprika ground_paprika black_pepper bors "
              "napraforgoolaj olivaolaj szarazteszta szojaszosz tinned tomato_juice paradicsomle tonhalkonzerv breadcrumb zsemlemorzsa",
    "frozen": "frozen fagyasztott ice_cream jegkrem fagyi pizza",
    "drinks": "water viz asvanyviz juice gyumolcsle almale narancsle soda uditő udito cola beer sor wine bor szorp syrup",
    "household": "toilet wc papir tissue zsebkendo napkin szalveta soap szappan shampoo sampon detergent mososzer mosogato "
                 "dishwasher sponge szivacs trash szemeteszsak foil folia toothpaste fogkrem battery elem",
}



def fold(text):
    """Lower case without accents, single spaces: the key that matches 'Tejföl' with 'tejfol' and 'TEJFÖL '."""
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return " ".join(plain.lower().split())


# Longest keyword first, so "ice cream" (written ice_cream) beats "cream" and "almale" beats "alma".
_KEYWORDS = sorted(((fold(word.replace("_", " ")), aisle) for aisle, words in KEYWORDS.items() for word in words.split()), key=lambda pair: -len(pair[0]))


def guess_aisle(name):
    folded = fold(name)
    words = folded.split()
    for keyword, aisle in _KEYWORDS:
        # Multi-word keywords match as a phrase; single ones match the start of any word (Hungarian compounds put
        # the food first: csirkemell, paradicsomszósz).
        # Short keywords ("so", salt) match whole words only, or "sorbet" would be salt.
        if (" " in keyword and keyword in folded) or any(word == keyword or (len(keyword) > 3 and word.startswith(keyword)) for word in words):
            return aisle
    return "other"


UNITS = {"g": ("g", 1), "gram": ("g", 1), "gramm": ("g", 1), "dkg": ("g", 10), "kg": ("g", 1000),
         "ml": ("ml", 1), "dl": ("ml", 100), "cl": ("ml", 10), "l": ("ml", 1000), "liter": ("ml", 1000)}
WHOLE = {"", "db", "fej", "szál"}
AMOUNT = re.compile(r"^\s*(\d+/\d+|\d+(?:[.,]\d+)?)\s*([^\d\s].*)?$")


def parse_amount(text):
    """(number, unit) for '500 g', '1,5 kg', '2', '1/2 cup'; None when the amount is free text ('a pinch')."""
    match = AMOUNT.match(text or "")
    if not match:
        return None
    number, unit = match.groups()
    if "/" in number:
        top, bottom = number.split("/")
        if int(bottom) == 0:
            return None
        value = int(top) / int(bottom)
    else:
        value = float(number.replace(",", "."))
    unit = (unit or "").strip()
    base, factor = UNITS.get(unit.lower(), (unit, 1))
    return value * factor, base


def format_amount(value, unit):
    if unit == "g" and value >= 1000:
        value, unit = value / 1000, "kg"
    elif unit == "ml" and value >= 1000:
        value, unit = value / 1000, "l"
    rounded = round(value, 2)
    number = str(int(rounded)) if rounded == int(rounded) else f"{rounded:.2f}".rstrip("0")
    return f"{number} {unit}".strip()


def add_amounts(first, second):
    """Two amounts of one item on the list: '500 g' + '1 kg' is '1.5 kg'; different kinds stay side by side."""
    if not first:
        return second or ""
    if not second:
        return first
    a, b = parse_amount(first), parse_amount(second)
    if a and b and (a[1].lower() == b[1].lower() or "" in (a[1], b[1]) and {a[1].lower(), b[1].lower()} <= WHOLE):
        return format_amount(a[0] + b[0], a[1] or b[1])  # "2 fej" and "1" are three onions
    return f"{first} + {second}"


def scale_amount(text, factor):
    """A recipe amount for a different number of portions. Free text is kept as it is."""
    parsed = parse_amount(text)
    if not parsed or factor == 1:
        return text or ""
    value, unit = parsed
    value *= factor
    if not unit:
        # Whole things (eggs, onions) round up to halves at least, never to zero.
        value = max(0.5, round(value * 2) / 2)
    elif unit in ("g", "ml") and value >= 10:
        value = round(value)  # 533 g, not 533.33 g
    return format_amount(value, unit)
