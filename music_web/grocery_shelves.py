"""The shelves of the Shop screen (27 Dec 2026): which tracker groups stand in which aisle, what they are called, and which
products a shelf shows first. Everything here works on rows of the price cache; nothing asks the network."""
import math
import re

from .groceries_aisles import fold, format_amount
from .grocery_basics import FOODS
from .grocery_groups import GROUPS, guess_group

# Shelf, the shopping list's aisle for what is bought there, and its tracker groups, the everyday ones first.
SHELVES = {id: (aisle, [int(number) for number in groups.split()]) for id, aisle, groups in (
    ("fruit", "produce", "31 28 32 33 29 1012 1006 1010 1004 30 1013 1014 1011 1017 1046 1047 1036 1037 1038 1039 1040 1041 1042 1043 1044 1045 1048 1054 1055"),
    ("vegetables", "produce", "34 41 40 35 38 36 39 1002 1007 1001 1003 1005 1018 1008 97 45 43 37 44 1016 1009 1015 1019 1020 1021 1022 1023 1024 1025 1026 1027 1028 1029 1030 1031 1032 1033 1034 1035 1049 1050 1051 1052 1053 42 1101"),
    ("dairy", "dairy", "1 14 12 6 105 7 9 2 84 3 81 106 8 114 82 11 5 116 113 108 109 110 10 107 111 112 115 13 4 63 68 1103 69 70 71 72 73 74 75 76 77 117 78 83"),
    ("bakery", "bakery", "46 94 47 48 49 1104 79"),
    ("meat", "meat", "18 85 17 19 27 23 16 86 21 20 15 119 118 64 87 26 24 25 88 90 89 22 92 93 91 1102 1121"),
    ("pantry", "pantry", "50 95 52 54 51 101 56 57 120 102 58 96 122 104 103 100 55 53 1105 1114 1115 1116 1119 80 99 121 1999"),
    ("frozen", "frozen", "60 59 1106 98 1107"),
    ("snacks", "pantry", "1108 1109"),
    ("drinks", "drinks", "67 61 62 1110 1111 1112 1113"),
    ("household", "household", "126 127 134 131 128 133 137 135 130 132 136 129 1118 1117"),
    ("care", "household", "145 143 141 138 147 139 153 151 152 149 154 155 156 157 158 159 160 140 146 148 1120"),
    ("baby", "other", "161 162 125 123 124 142 144 150 163"),
)}
SHELF_OF = {group: shelf for shelf, (_, groups) in SHELVES.items() for group in groups}

# The names of groups that the shopping list has no words for.
KINDS = {int(number): {"en": en, "hu": hu} for number, en, hu in (line.split("|") for line in """
4|long-life milk, 1.5%|tartós tej, 1,5%
10|Trappista, whole|trappista tömbsajt
42|new potatoes|újburgonya
63|baking margarine|sütőmargarin
70|lactose-free sour cream|laktózmentes tejföl
71|lactose-free yoghurt|laktózmentes joghurt
72|lactose-free kefir|laktózmentes kefir
73|lactose-free cottage cheese|laktózmentes túró
74|lactose-free Trappista|laktózmentes trappista
75|lactose-free margarine|laktózmentes margarin
76|lactose-free butter|laktózmentes vaj
77|lactose-free butter cream|laktózmentes vajkrém
78|plant-based sour cream|növényi tejföl
79|gluten-free bread|gluténmentes kenyér
80|gluten-free pasta|gluténmentes tészta
83|plant-based cream|növényi tejszín
87|beef eye round|fehérpecsenye
89|pork belly bacon|császárszalonna
91|carp|ponty
93|sea fish fillet|tengeri halfilé
94|bread rolls|zsemle
99|gluten-free flour|gluténmentes liszt
102|tea|tea
103|cocoa powder, 10 to 12%|kakaópor, 10-12%
104|cocoa powder, 20 to 22%|kakaópor, 20-22%
107|Emmental|ementáli
111|Camembert|camembert
112|Brie|brie
115|processed cheese|ömlesztett sajt
116|túró bars|túródesszert
117|lactose-free túró bars|laktózmentes túródesszert
121|olive pomace oil|olívapogácsa-olaj
123|baby food in jars|bébiétel
124|baby porridge|tej- és gabonapép
125|baby formula|tápszer
126|toilet paper|toalettpapír
127|kitchen roll|papírtörlő
128|tissues|papír zsebkendő
129|aluminium foil|alufólia
130|washing powder|mosópor
131|liquid detergent|folyékony mosószer
132|laundry capsules|mosókapszula
133|fabric softener|öblítő
135|dishwasher tablets|mosogatótabletta
136|scouring cream|folyékony súrolószer
137|household cleaner|általános tisztítószer
138|liquid soap|folyékony szappan
139|soap|szappan
140|hand sanitiser|kézfertőtlenítő gél
141|shampoo|sampon
142|baby shampoo|babasampon
143|shower gel|tusfürdő
144|baby bath|babafürdető
145|toothpaste|fogkrém
146|children's toothpaste|gyermekfogkrém
147|toothbrushes|fogkefe
148|children's toothbrushes|gyermekfogkefe
149|body lotion|testápoló
150|baby lotion|babatestápoló
151|roll-on deodorant|golyós dezodor
152|deodorant stick|izzadásgátló stift
153|deodorant spray|dezodor
154|disposable razors|eldobható borotva
155|razor blades|borotvabetét
156|shaving foam|borotvahab
157|shaving gel|borotvazselé
158|sanitary pads|egészségügyi betét
159|panty liners|tisztasági betét
160|tampons|tampon
161|nappies|nadrágpelenka
162|nappy pants|bugyipelenka
163|baby powder|hintőpor
1101|more fruit and vegetables|más zöldség és gyümölcs
1102|cold cuts and sausages|felvágottak és kolbászok
1103|more dairy|más tejtermékek
1104|pastries|péksütemények
1105|ready meals|készételek
1106|pizza and frozen snacks|pizza és fagyasztott falatok
1107|more frozen food|más fagyasztott ételek
1108|sweets and biscuits|édességek és kekszek
1109|crisps and nuts|chipsek és magvak
1110|soft drinks|üdítők
1111|beer and cider|sör és cider
1112|wine and sparkling wine|bor és pezsgő
1113|spirits|tömény italok
1114|sauces and spices|szószok és fűszerek
1115|tins and jars|konzervek és befőttek
1116|cereals and spreads|gabonapelyhek és krémek
1117|pet food|állateledel
1118|more household items|más háztartási áruk
1119|baking and more|sütés és egyebek
1120|more body care|más testápolás
1121|more meat and fish|más hús és hal
1999|other products|egyéb termékek
""".strip().splitlines())}
KINDS.update({id: group.label() for id, group in GROUPS.items()})
WORDS = {id: [fold(text) for text in (label["en"], label["hu"], *(GROUPS[id].names if id in GROUPS else ()))] for id, label in KINDS.items()}

# What a family without a history sees first, in the order of a kitchen.
BASICS = (1, 46, 14, 31, 34, 41, 12, 18, 105, 50, 40, 6, 28, 95, 36, 27, 54, 51, 101, 67)
BY_100_G = {10, 24, 25, 26, 27, 37, 39, 88, 89, 90, *range(105, 116)}  # cold cuts, cheese and garlic by weight
FIRST = 12


def label(category):
    return KINDS.get(category, {"en": "other", "hu": "egyéb"})


def step(product):
    """How much one press of + adds of something sold by weight, in grams."""
    return 100 if product["category"] in BY_100_G else 500


def amount_for(product, count):
    """The shopping list's amount for so many presses of +. One pack needs no number."""
    if product["loose"]:
        return format_amount(count * step(product), "g")
    return str(count) if count > 1 else ""


def count_of(product, amount):
    """How many presses of + an amount on the list stands for, at least one."""
    from .grocery_prices import BASE, SHORT, wanted
    kind, value = wanted(amount)
    if product["loose"]:
        grams = value if kind == "weight" else 1000 * value if kind == "count" else 1000
        return max(1, round(grams / step(product)))
    if kind == "count":
        return max(1, math.ceil(value))
    if kind == "weight" and product["unit"] in BASE:
        return max(1, math.ceil(value / (product["pack"] * BASE[product["unit"]]) - SHORT))
    return 1


def pack_text(product):
    """What is in one pack, "450 g" or "10 db", for a name that does not say so."""
    unit = product["unit"]
    if unit == "kg" or unit == "l":
        return format_amount(product["pack"] * 1000, "g" if unit == "kg" else "ml")
    return format_amount(product["pack"], unit)


def list_name(product):
    """The product as the shopping list calls it: with its size, which the shopper needs in front of the shelf."""
    name = product["name"]
    if not product["loose"] and product["id"] not in FOODS and not re.search(r"\d\s*(?:kg|g|dkg|l|ml|cl|dl|db|lap|tekercs|m)\b", fold(name)):
        name = f"{name} {pack_text(product)}"
    return name[:80].strip()


def short_name(product):
    """The name without the size, which stands beside it: "Tej 2,8% 1 l" is "Tej 2,8%"."""
    if product["loose"]:
        return product["name"]
    counted = product["unit"] not in ("kg", "l")

    def drop(found):
        value, unit = float(found[1].replace(",", ".")), found[2].lower()
        size = value if unit == "db" else value * {"kg": 1000, "l": 1000, "dl": 100, "dkg": 10, "cl": 10}.get(unit, 1)
        return " " if (unit == "db") == counted and abs(size - product["pack"] * (1 if counted else 1000)) < 1.01 else found[0]
    name = re.sub(r"[\s,/-]*(?<![\d.,])(\d+(?:[.,]\d+)?)\s?(kg|dkg|g|dl|cl|ml|l|db)\b(?!\s*[/x])", drop, product["name"], flags=re.IGNORECASE)
    name = re.sub(r"\(\s*\)|(?<=\w) db$", "", " ".join(name.split())).replace(" ,", ",").strip(" ,.-/")
    return name if len(name) > 3 else product["name"]


def view(product):
    """A product as the app shows it: what one press of + adds, and its price. The price of a unit stays out where it says
    nothing, such as one sheet of paper or a litre that is the whole pack."""
    if product["price"] is None:
        return {"id": product["id"], "name": short_name(product), "price": None, "was": None, "unit_price": None, "unit": product["unit"],
                "step": step(product) if product["loose"] else 0, "size": "", "picture": False}
    share = step(product) / 1000 if product["loose"] else 1
    size = format_amount(step(product), "g") if product["loose"] else pack_text(product)
    unit_price = round(product["unit_price"], 1)
    alone = product["unit"] == "db" and (unit_price < 5 or product["pack"] == 1) or not product["loose"] and product["pack"] == 1
    # Some shops send the price of the pack as the price of a kilogram: 99 Ft/kg for a bar of 30 g that costs 99 Ft.
    if not product["loose"] and product["pack"] and unit_price and not .8 < product["price"] / product["pack"] / unit_price < 1.25:
        alone = True
    return {"id": product["id"], "name": short_name(product), "price": round(product["price"] * share), "was": round(product["was"] * share) if product["was"] else None,
            "unit_price": None if alone else unit_price, "unit": product["unit"], "step": step(product) if product["loose"] else 0,
            "size": "" if product["unit"] == "db" and not 1 < product["pack"] < 200 else size, "picture": bool(product["picture"]),
            **{key: product[key] for key in ("with", "until", "seen", "family", "at") if product.get(key)}}


def same(product):
    """What makes two products one for whoever looks at a list: the words of the name and the size. Yoghurts of several
    flavours often share one name and have a barcode each."""
    return " ".join(sorted(re.findall(r"[a-z0-9]+", product["search"]))), round(product["pack"] or 0, 3)


def once(products, keep=()):
    """Every name, size and price once: the product in keep, else one with a picture."""
    chosen = {}
    for product in products:
        key = *same(product), product["price"], product["was"], product["chain"] if "chain" in product else ""
        if key not in chosen or (product["id"] in keep, bool(product["picture"])) > (chosen[key]["id"] in keep, bool(chosen[key]["picture"])):
            chosen[key] = product
    return list(chosen.values())


def by_kind(products):
    kinds = {}
    for product in products:
        kinds.setdefault(product["category"], []).append(product)
    return kinds


def usual_first(products, category):
    """A group's products, the best buy for the usual amount first, and without a picture last."""
    from .grocery_prices import cost
    group = GROUPS.get(category)

    def key(product):
        price = cost(product, ("pack", None), group) if group else product["unit_price"]
        return not product["picture"], price is None, price or 0, product["name"]
    return sorted(products, key=key)


def front(kinds, groups, length=FIRST):
    """What a shelf shows first: one product of every group in turn, then the second of each."""
    queues = [usual_first(kinds[group], group) for group in groups if group in kinds]
    chosen, turn = [], 0
    while len(chosen) < length and any(turn < len(queue) for queue in queues):
        chosen += [queue[turn] for queue in queues if turn < len(queue)]
        turn += 1
    return chosen[:length]


def offers(products, length=FIRST):
    """What costs less today than usual, the largest saving in percent first, no more than two of one group."""
    found, seen = [], {}
    for product in sorted((product for product in products if product["was"]), key=lambda product: (not product["picture"], product["price"] / product["was"])):
        if product["category"] not in SHELF_OF or seen.get(product["category"], 0) == 2:
            continue
        seen[product["category"]] = seen.get(product["category"], 0) + 1
        found.append(product)
    return found[:length]


def search(products, text, length=60):
    """Products for typed words: what the word means first ("banán" is the fruit, then baby food with banana)."""
    typed = re.sub(r"[^a-z0-9%.]+", " ", fold(text).replace(",", ".")).split()
    if not typed:
        return []
    meant, found = guess_group(text), []
    kinds = {category: all(any(word.startswith(part) for name in names for word in name.split()) for part in typed) for category, names in WORDS.items()}
    for product in products:
        name = product["search"].replace(",", ".")
        words = re.split(r"[^a-z0-9%.]+", name)
        if meant and product["category"] == meant.id:
            rank = 0
        elif kinds.get(product["category"]):
            rank = 1
        elif all(any(word.startswith(part) for word in words) for part in typed):
            rank = 2
        elif all(part in name for part in typed):
            rank = 3
        else:
            continue
        shelf = SHELF_OF.get(product["category"])
        found.append((rank + (4 if shelf == "baby" else 0), not product["picture"], product["unit_price"], product["name"], product))
    return [entry[-1] for entry in sorted(found, key=lambda entry: entry[:4])][:length]
