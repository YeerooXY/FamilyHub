"""The foods everyone finds in the diary from the first day (29 Dec 2026).

Typical figures for the usual amount, rounded from USDA FoodData Central (public domain) and, for Hungarian dishes, worked out from
an ordinary home recipe. They are marked as estimates. No shop's or chain's own data is in here."""
from .food_store import clean_food

FIGURES = ("kcal", "protein", "carbs", "fat", "sugar", "saturated", "fibre", "salt")
# place|icon|English|Hungarian|amount unit|grams|the figures above|percent of plants|marks (r rough, d drink, s sweetened)
LINES = """
home|scrambled-eggs|Scrambled eggs|Rántotta|1 portion|130|210 14 2 16 1 5 0 .9|0|r
home|egg|Boiled egg|Főtt tojás|1 piece|50|78 6.3 .6 5.3 .6 1.6 0 .16|0|
home|toast|Toast with butter|Vajas pirítós|1 slice|40|120 3 15 5.5 1.5 3 1 .4|0|
home|bread|Bread|Kenyér|1 slice|50|130 4.3 25 1 1.5 .2 1.6 .6|0|
home|oatmeal|Porridge with milk|Zabkása tejjel|1 bowl|300|290 12 43 8 13 3.8 5 .25|0|r
home|cereal|Cereal with milk|Müzli tejjel|1 bowl|250|300 10 46 8 20 3.5 4 .4|5|r
home|soup|Chicken soup|Húsleves|1 bowl|350|180 15 17 5.5 4 1.5 2 2.2|15|r
home|soup|Vegetable soup|Zöldségleves|1 bowl|350|140 4 18 5.5 7 1.5 4 1.9|45|r
home|beans|Bean soup|Bableves|1 bowl|400|410 21 36 20 6 7 9 2.6|45|r
home|stew|Goulash soup|Gulyásleves|1 bowl|400|360 25 26 17 5 6 4 2.4|35|r
home|stew|Chicken paprikash with nokedli|Paprikás csirke nokedlivel|1 portion|450|680 43 58 30 5 11 3 2.3|10|r
home|stew|Pork stew|Sertéspörkölt|1 portion|250|400 33 6 27 3 9 1 1.8|15|r
home|spaghetti|Spaghetti bolognese|Bolognai spagetti|1 portion|400|620 32 74 21 9 8 5 1.9|20|r
home|pasta|Pasta with tomato sauce|Paradicsomos tészta|1 portion|350|470 15 78 10 11 3 6 1.4|25|r
home|vegetables|Lecsó with sausage|Kolbászos lecsó|1 portion|350|360 14 15 27 10 9 5 2.4|65|r
home|beans|Lentil stew|Lencsefőzelék|1 portion|350|330 18 46 8 4 1.8 13 1.7|60|r
home|vegetables|Spinach stew|Spenótfőzelék|1 portion|300|230 9 20 12 7 5 5 1.6|60|r
home|plate|Schnitzel|Rántott hús|1 piece|160|430 32 19 25 1 5 1 1.3|0|
home|chicken|Grilled chicken breast|Grillezett csirkemell|1 piece|150|250 46 0 5.5 0 1.5 0 .9|0|
home|fish|Grilled salmon|Sült lazac|1 piece|150|310 33 0 19 0 3.9 0 .5|0|
home|rice|Rice|Rizs|1 portion|180|235 4.9 51 .6 .1 .2 .8 .8|0|r
home|potato|Boiled potatoes|Főtt burgonya|1 portion|250|215 4.7 47 .3 2.5 .1 5 .9|0|r
home|potato|Mashed potatoes|Krumplipüré|1 portion|250|260 5 40 9 4 5.5 4 1.3|0|r
home|plate|Layered potatoes|Rakott krumpli|1 portion|400|690 27 47 42 6 19 5 3|0|r
home|plate|Stuffed cabbage|Töltött káposzta|1 portion|400|520 26 27 34 8 13 7 3.4|50|r
home|pancake|Pancake with jam|Lekváros palacsinta|1 piece|75|165 4 26 5 12 1.3 .7 .15|10|
home|salad|Mixed salad|Vegyes saláta|1 bowl|200|90 2 9 5 6 .8 3 .6|85|r
home|sandwich|Ham and cheese sandwich|Sonkás-sajtos szendvics|1 piece|150|360 19 36 15 4 8 2.5 2.2|5|
home|yoghurt|Greek yoghurt with honey|Görög joghurt mézzel|1 portion|170|210 8 18 12 18 7.5 0 .1|0|r
fastfood|langos|Lángos with cheese|Sajtos-tejfölös lángos|1 piece|300|850 22 85 47 5 18 4 2.8|0|
fastfood|kebab|Doner kebab in pita|Gyros pitában|1 piece|350|690 34 63 33 7 9 5 3.4|20|
fastfood|pizza|Pizza, 32 cm|Pizza, 32 cm|1 slice|60|160 6.5 19 6 2 2.7 1.2 .8|10|
fastfood|hot-dog|Hot dog|Hot dog|1 piece|150|400 14 33 23 6 8 2 2.4|0|
fastfood|fries|French fries, small|Sült krumpli, kicsi|1 portion|90|270 3 35 13 .3 1.5 3.4 .5|0|
fastfood|burger|Cheeseburger|Sajtburger|1 piece|120|300 15 31 13 7 5.5 2 1.8|5|
cinema|popcorn|Salted popcorn|Sós popcorn|1 l|33|175 2.8 18 10 .3 1.5 3.6 .8|0|
cinema|popcorn|Butter popcorn|Vajas popcorn|1 l|35|185 2.8 18 11 .4 5 3.5 .8|0|
cinema|chips|Nachos with cheese dip|Nachos sajtszósszal|1 portion|180|640 11 68 35 4 8 6 3.2|0|
bakery|croissant|Butter croissant|Vajas croissant|1 piece|60|245 5 27 13 6 7 1.5 .6|0|
bakery|roll|Bread roll|Zsemle|1 piece|54|145 4.8 29 .9 1.2 .2 1.3 .7|0|
bakery|roll|Pogácsa|Pogácsa|1 piece|50|190 4.5 18 11 1 6 .8 .9|0|
bakery|pie|Kakaós csiga|Kakaós csiga|1 piece|90|340 6 47 14 19 6.5 2 .6|0|
bakery|doughnut|Doughnut|Fánk|1 piece|60|255 3.7 29 14 12 6 1 .5|0|
drinks|coffee|Coffee with milk|Tejes kávé|1 cup|180|45 2.4 3.6 2.4 3.6 1.4 0 .08|0|d
drinks|coffee|Black coffee|Fekete kávé|1 cup|60|2 .1 0 0 0 0 0 0|0|d
drinks|tea|Tea without sugar|Tea cukor nélkül|1 cup|250|1 0 .2 0 0 0 0 0|0|d
drinks|water|Water|Víz|1 glass|250|0 0 0 0 0 0 0 0|0|d
drinks|milk|Milk, 2.8%|Tej, 2,8%|1 glass|250|145 8 12 7 12 4.5 0 .25|0|d
drinks|juice|Orange juice|Narancslé|1 glass|250|112 1.7 26 .5 21 .1 .5 0|100|d
drinks|cola|Cola|Kóla|1 can|330|139 0 35 0 35 0 0 0|0|d
drinks|cola|Sugar free cola|Cukormentes kóla|1 can|330|1 0 0 0 0 0 0 .03|0|ds
drinks|lemon-soda|Sugar free lemon soda|Cukormentes citromos üdítő|1 can|330|3 0 0 0 0 0 0 .1|0|ds
drinks|energy-drink|Energy drink|Energiaital|1 can|250|115 0 28 0 27 0 0 .25|0|d
drinks|beer|Beer|Sör|1 can|500|215 2.3 16 0 0 0 0 .05|0|d
drinks|wine|Red wine|Vörösbor|1 glass|150|125 .1 3.8 0 .9 0 0 0|0|d
sweets|chocolate|Dark chocolate|Étcsokoládé|1 portion|20|115 1.6 8 8.5 5 5 2.2 0|0|
sweets|candy|Gummy sweets|Gumicukor|1 portion|30|100 2 23 0 14 0 0 .02|0|
sweets|ice-cream|Ice cream|Fagylalt|1 scoop|60|125 2.1 14 6.6 13 4 .4 .1|0|
sweets|cake|Chocolate cake|Csokoládétorta|1 slice|100|370 5 50 17 35 7 2.5 .7|0|
sweets|cookie|Chocolate chip cookie|Csokis keksz|1 piece|16|78 .9 9.3 4.5 5 2 .4 .1|0|
shop|banana|Banana|Banán|1 piece|120|107 1.3 24 .4 15 .1 3.1 0|100|
shop|apple|Apple|Alma|1 piece|180|94 .5 21 .4 19 .1 4.3 0|100|
shop|orange|Orange|Narancs|1 piece|150|70 1.4 14 .2 14 0 3.6 0|100|
shop|berries|Berries|Bogyós gyümölcs|1 portion|100|45 .8 8 .4 6 0 4 0|100|r
shop|tomato|Tomato|Paradicsom|1 piece|100|18 .9 2.7 .2 2.6 0 1.2 .01|100|
shop|cheese|Trappista cheese|Trappista sajt|1 slice|20|71 5 .2 5.6 .1 3.7 0 .32|0|
shop|ham|Ham|Sonka|1 slice|20|22 3.6 .3 .7 .2 .2 0 .45|0|
shop|cottage-cheese|Cottage cheese|Túró|1 portion|125|175 17 4.5 10 4.5 6.5 0 .1|0|r
shop|yoghurt|Plain yoghurt|Natúr joghurt|1 cup|150|95 5.3 7 5 7 3.2 0 .17|0|
shop|chocolate|Túró Rudi|Túró Rudi|1 piece|30|118 3.3 12 6.3 11 4.6 .4 .04|0|
shop|nuts|Mixed nuts|Vegyes magvak|1 portion|30|180 5.5 4.5 16 1.5 2 2.3 0|80|r
shop|chips|Potato crisps|Burgonyachips|1 portion|30|160 2 15 10 .3 1 1.3 .4|0|r
shop|protein-bar|Protein bar|Fehérjeszelet|1 piece|50|185 16 17 6 2 3.5 3 .3|0|
supplements|protein-powder|Whey protein|Tejsavófehérje|1 scoop|30|118 23 2.3 2 1.6 1.2 .2 .15|0|
supplements|shake|Protein shake with milk|Fehérjeturmix tejjel|1 glass|330|275 32 17 9.5 16 6 .2 .45|0|d
supplements|creatine|Creatine|Kreatin|1 scoop|5|0 0 0 0 0 0 0 0|0|
supplements|pre-workout|Pre-workout|Edzés előtti por|1 scoop|10|10 0 2 0 0 0 0 .1|0|
supplements|vitamins|Vitamins|Vitamin|1 piece|1|0 0 0 0 0 0 0 0|0|
"""


def read(line):
    place, icon, name, hu, amount, grams, figures, plants, marks = line.split("|")
    count, unit = amount.split()
    food = clean_food({"place": place, "icon": icon, "name": name, "hu": hu, "brand": "", "unit": unit, "amount": float(count), "grams": float(grams), "cost": None, "about": True,
                       "values": dict(zip(FIGURES, map(float, figures.split()), strict=True)), "plants": int(plants), "rough": "r" in marks, "drink": "d" in marks, "sweetened": "s" in marks})
    if food is None:
        raise ValueError(line)
    if place == "supplements" and food["values"]["kcal"] < 15:
        food["score"] = None  # a letter for creatine or a vitamin says nothing
    return food


def basics():
    return [read(line) for line in LINES.strip().splitlines()]
