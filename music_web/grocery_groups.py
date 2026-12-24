"""Which price-tracker group a shopping list item means (23 Dec 2026).

One line per group: tracker category, English label, Hungarian label, the usual amount to buy (kg, l or pieces),
weight of one piece in grams (fresh produce only), and the names that mean it. A name must match as a whole:
"paprika powder" or "tomato sauce" is not in a group and shows no price, because a wrong price is worse than none."""
import re

from .groceries_aisles import fold

TABLE = """
1|fresh milk, 2.8%|friss tej, 2,8%|1||milk; fresh milk; whole milk; semi-skimmed milk; tej; friss tej; tej 2.8%; 2.8% tej; 2.8% milk
2|fresh milk, 1.5%|friss tej, 1,5%|1||low fat milk; tej 1.5%; 1.5% tej; 1.5% milk; zsirszegeny tej
3|long-life milk, 2.8%|tartós tej, 2,8%|1||uht milk; long life milk; uht tej; tartos tej; dobozos tej
69|lactose-free milk|laktózmentes tej|1||lactose free milk; laktozmentes tej
5|sour cream, 20%|tejföl, 20%|0.45||tejfol 20%; 20% tejfol
6|sour cream, 12%|tejföl, 12%|0.45||sour cream; soured cream; tejfol; tejfol 12%; 12% tejfol
7|natural yoghurt|natúr joghurt|0.175||yogurt; yoghurt; natural yogurt; natural yoghurt; plain yogurt; joghurt; natur joghurt
84|fruit yoghurt|gyümölcsjoghurt|0.15||fruit yogurt; fruit yoghurt; gyumolcsjoghurt; gyumolcsos joghurt
8|kefir|kefir|0.45||kefir
9|cottage cheese (túró)|túró|0.25||cottage cheese; curd cheese; turo; tehenturo; quark
105|Trappista cheese|trappista sajt|0.3||cheese; trappista; trappista cheese; sajt; trappista sajt
106|sliced Trappista cheese|szeletelt trappista|0.125||sliced cheese; szeletelt sajt; szeletelt trappista
108|Cheddar|cheddar|0.2||cheddar; cheddar cheese; cheddar sajt
109|Gouda|gouda|0.2||gouda; gouda cheese; gouda sajt
110|Edam|edami|0.2||edam; edami; edami sajt; edam cheese
113|feta|feta|0.2||feta; feta cheese; feta sajt
114|mozzarella|mozzarella|0.125||mozzarella; mozzarella cheese; mozzarella sajt; mozzarella golyo
11|margarine|margarin|0.5||margarine; margarin
12|butter|vaj|0.25||butter; vaj; teavaj
13|butter cream|vajkrém|0.25||vajkrem; spreadable butter
14|eggs|tojás|10||egg; tojas; fresh eggs; friss tojas; free-range egg; egg yolk; egg white; tojassarga; tojassargaja; tojasfeherje; tojas sargaja; tojas feherje
81|cooking cream|főzőtejszín|0.2||cream; cooking cream; tejszin; fozotejszin
82|whipping cream|habtejszín|0.2||whipping cream; heavy cream; double cream; habtejszin
15|pork leg|sertéscomb|1||pork leg; sertescomb
16|pork loin|sertéskaraj|1||pork chop; pork loin; pork; karaj; sertes karaj; serteskaraj; disznohus; serteshus
85|minced pork|darált sertéshús|0.5||mince; minced meat; ground pork; minced pork; pork mince; daralt hus; daralthus; daralt serteshus
119|pork neck|sertéstarja|1||pork neck; tarja; sertestarja
118|pork ribs|sertésoldalas|1||pork ribs; ribs; oldalas; sertesoldalas
17|whole chicken|egész csirke|1.5||chicken; whole chicken; csirke; egesz csirke
18|chicken breast|csirkemell|1||chicken breast; chicken breast fillet; skinless chicken breast; boneless chicken breast; skinless, boneless chicken breast; skinless and boneless chicken breast; csirkemell; csirkemellfile; csirkemell file
19|chicken legs|csirkecomb|1||chicken thigh; chicken leg; chicken drumstick; csirkecomb; csirke comb
20|chicken wings|csirkeszárny|1||chicken wing; csirkeszarny
21|turkey breast|pulykamell|0.5||turkey; turkey breast; pulykamell; pulykamellfile; pulyka
64|beef shank|marhalábszár|0.5||beef; beef shank; marhahus; marhalabszar; marha
86|minced beef|darált marhahús|0.4||minced beef; ground beef; beef mince; lean beef mince; daralt marhahus; daralt marha
22|lard|sertészsír|0.4||lard; zsir; serteszsir
23|frankfurters|virsli|0.14||virsli; frankfurter; hot dog sausage
24|bologna (párizsi)|párizsi|0.4||parizsi; bologna
25|winter salami|téliszalámi|0.4||salami; winter salami; szalami; teliszalami
27|ham|sonka|0.1||ham; sonka; sliced ham; szeletelt sonka
26|turkey ham|pulykasonka|0.1||turkey ham; pulykasonka; pulykamell sonka
88|dry sausage|kolbász|0.1||sausage; kolbasz; szarazkolbasz; fustolt kolbasz
90|smoked bacon|kolozsvári szalonna|0.3||bacon; smoked bacon; szalonna; fustolt szalonna; kolozsvari szalonna; bacon szalonna
92|catfish fillet|harcsafilé|0.5||catfish; catfish fillet; harcsa; harcsafile
28|apples|alma|1|200|apple; alma; piros alma; red apple
29|pears|körte|1|180|pear; korte
31|bananas|banán|1|180|banana; banan
32|lemons|citrom|0.5|120|lemon; citrom
33|oranges|narancs|1|220|orange; narancs
30|strawberries|eper|0.25||strawberry; strawberries; eper; foldieper
34|tomatoes|paradicsom|0.5|110|tomato; tomatoes; paradicsom; furtos paradicsom
35|green peppers|zöldpaprika|0.5|90|pepper; paprika; green pepper; bell pepper; zoldpaprika; tv paprika; etkezesi paprika
36|carrots|sárgarépa|1|90|carrot; sargarepa; repa
37|parsley root|petrezselyemgyökér|0.5|80|parsley root; parsnip; petrezselyemgyoker; feherrepa; gyoker
38|cucumber|uborka|1||cucumber; uborka; kigyouborka
39|garlic|fokhagyma|0.05|50|garlic; fokhagyma
40|onions|vöröshagyma|1|110|onion; hagyma; voroshagyma
41|potatoes|burgonya|2|150|potato; potatoes; baking potatoes; burgonya; krumpli
43|cabbage|fejes káposzta|1.5|1500|cabbage; kaposzta; fejes kaposzta
44|savoy cabbage|kelkáposzta|0.9|900|savoy cabbage; kelkaposzta
45|cauliflower|karfiol|0.9|900|cauliflower; karfiol
97|broccoli|brokkoli|0.45|450|broccoli; brokkoli
59|frozen peas|fagyasztott zöldborsó|0.45||peas; frozen peas; borso; zoldborso; fagyasztott borso; fagyasztott zoldborso; mirelit borso
60|chips for frying|hasábburgonya|1||frozen chips; french fries; fries; hasabburgonya; sultkrumpli
98|frozen broccoli|fagyasztott brokkoli|0.45||frozen broccoli; fagyasztott brokkoli; mirelit brokkoli
46|white bread|fehér kenyér|0.4||bread; white bread; kenyer; feher kenyer
47|half-brown bread|félbarna kenyér|0.4||brown bread; barna kenyer; felbarna kenyer
48|wholemeal bread|teljes kiőrlésű kenyér|0.4||wholemeal bread; whole wheat bread; teljes kiorlesu kenyer
49|rye bread|rozskenyér|0.4||rye bread; rozskenyer; rozsos kenyer
50|pasta|száraztészta|0.5||pasta; teszta; szarazteszta; spaghetti; spagetti
58|plain biscuits|háztartási keksz|0.2||biscuit; haztartasi keksz; keksz
51|sunflower oil|napraforgóolaj|1||oil; sunflower oil; cooking oil; vegetable oil; olaj; etolaj; napraforgo olaj; napraforgoolaj
52|plain flour|finomliszt|1||flour; plain flour; liszt; finomliszt; buzaliszt
53|strudel flour|rétesliszt|1||strudel flour; retesliszt
54|sugar|kristálycukor|1||sugar; caster sugar; granulated sugar; cukor; kristalycukor
55|icing sugar|porcukor|0.5||icing sugar; powdered sugar; porcukor
120|olive oil|olívaolaj|0.5||olive oil; olivaolaj; oliva olaj; extra virgin olive oil
56|tinned sweetcorn|kukoricakonzerv|0.28||corn; sweetcorn; kukorica; kukoricakonzerv; csemegekukorica
57|pickled gherkins|csemegeuborka|0.65||pickles; pickle; gherkin; csemegeuborka; savanyu uborka
61|orange juice|narancslé|1||orange juice; narancsle
62|apple juice|almalé|1||apple juice; almale
67|mineral water|ásványvíz|1.5||water; mineral water; viz; asvanyviz; szensavas viz; szensavas asvanyviz; mentes viz; sparkling water
95|rice|rizs|1||rice; rizs; feher rizs; white rice
96|lentils|lencse|0.5||lentil; lencse
100|peanuts|földimogyoró|0.2||peanut; foldimogyoro; mogyoro
101|ground coffee|őrölt kávé|0.25||coffee; ground coffee; kave; orolt kave
122|coffee beans|szemes kávé|1||coffee bean; szemes kave
68|plant drink|növényi ital|1||oat milk; almond milk; soy milk; plant milk; zabital; zabtej; mandulatej; novenyi tej; novenyi ital
134|washing-up liquid|mosogatószer|0.5||dish soap; washing up liquid; dishwashing liquid; mosogatoszer
""".strip()

# Words that say nothing about which product is meant, so "large fresh onions" still means onions.
NEUTRAL = {"fresh", "friss", "large", "small", "nagy", "kicsi", "kis", "some", "db", "loose", "ledig", "hazai", "organic", "bio", "red", "piros", "yellow", "sarga",
           # How warm or ready a recipe wants it: "szobahőmérsékletű vaj" is bought as butter.
           "puha", "lagy", "hideg", "langyos", "olvasztott", "szoba", "homersekletu", "szobahomersekletu", "sotlan", "tisztitott", "egesz", "erett",
           "soft", "softened", "cold", "warm", "melted", "salted", "unsalted", "whole", "ripe"}


COUNTED = {14, 38}  # eggs and cucumbers are sold by the piece
TINNED = {56, 57}  # sweetcorn and gherkins come in tins and jars


class Group:
    def __init__(self, line):
        number, self.en, self.hu, usual, piece, names = line.split("|")
        self.id = int(number)
        self.usual = float(usual) if self.id in COUNTED else float(usual) * 1000
        self.piece = int(piece) if piece else None
        self.names = [fold(name) for name in names.split(";")]

    def label(self):
        return {"en": self.en, "hu": self.hu}


GROUPS = {group.id: group for group in map(Group, TABLE.splitlines())}


def _key(name):
    """The name without neutral words, and English plurals as singulars: 'Fresh Tomatoes' and 'tomato' share a key."""
    def singular(word):
        for ending, replacement in (("ies", "y"), ("oes", "o"), ("ches", "ch"), ("s", "")):
            if len(word) > len(ending) + 2 and word.endswith(ending) and not word.endswith(("ss", "us", "is")):
                return word[:-len(ending)] + replacement
        return word
    words = re.sub(r"[^a-z0-9.%]+", " ", fold(name).replace(",", ".")).split()
    kept = [word for word in words if word not in NEUTRAL] or words
    return " ".join(singular(word) for word in kept)


_NAMES = {_key(name): group.id for group in GROUPS.values() for name in group.names}
# A colour or kind that is part of a listed name wins over the neutral reading.
_EXACT = {name: group.id for group in GROUPS.values() for name in group.names}


WATER = {"viz", "csapviz", "meleg viz", "forro viz", "water", "tap water", "hot water", "boiling water", "lukewarm water", "iced water"}


def tap_water(name):
    """Water in a recipe comes from the tap; on the shopping list the same word means bottles."""
    return _key(name) in WATER


def guess_group(name):
    found = _EXACT.get(fold(name)) or _NAMES.get(_key(name))
    return GROUPS[found] if found else None
