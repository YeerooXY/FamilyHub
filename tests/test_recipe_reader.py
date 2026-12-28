"""Recipes read from web pages (24 Dec 2026). The pages are small ones made for the test; none is fetched."""
import gzip
import http.client
import http.server
import io
import json
import threading
import unittest
import urllib.parse
from unittest.mock import patch

from music_web import public_fetch
from music_web.recipe_lines import read_line, read_lines
from music_web.recipe_reader import decode, link_of, portions_of, read_link, read_page, steps_of

URL = "https://www.pelda.hu/recept/leves"

# What a site writes, and what the recipe keeps of it: amount | name | note.
LINES = {
    "1 közepes fej Vöröshagyma finomra vágva": "1 fej|Vöröshagyma|közepes, finomra vágva",
    "0 ízlés szerint Só": "|Só|ízlés szerint",
    "1 citromból nyert Citromhéj": "1|citrom|Citromhéj",
    "1 fél citromból nyert Citromlé": "1/2|citrom|Citromlé",
    "3 db citrom reszelt héja": "3|citrom|reszelt héja",
    "2 teáskanál Mustár opcionális": "2 tk|Mustár|opcionális",
    "1 db Tojás az eresztékhez": "1|Tojás|az eresztékhez",
    "750 g Csirkemellfilé vagy filézett csirkecomb kockákra vágva": "750 g|Csirkemellfilé|vagy filézett csirkecomb kockákra vágva",
    "0.5 mokkáskanál őrölt kömény": "1/2 mk|őrölt kömény|",
    "2-3 ek Cukor": "3 ek|Cukor|",
    "1,5 dl tejszín": "1.5 dl|tejszín|",
    "1/2 csokor Kapor": "1/2 csokor|Kapor|",
    "kevés Olaj": "|Olaj|kevés",
    "1 nagyobb Burgonya": "1|Burgonya|nagyobb",
    "Víz": "|Víz|",
    "4 ek. kristálycukor": "4 ek|kristálycukor|",
    "30 dkg gomba (csiperke)": "30 dkg|gomba|csiperke",
    "olaj a sütéshez": "|olaj|a sütéshez",
    "1 késhegynyi szerecsendió": "1 késhegynyi|szerecsendió|",
    "kb. 20 dkg liszt": "20 dkg|liszt|",
    "liszt: 50 dkg": "50 dkg|liszt|",
    "másfél dl tej": "1.5 dl|tej|",
    "egy csipet só": "1 csipet|só|",
    "20 dkg Dió darált": "20 dkg|darált Dió|",
    "1 kis Zeller apró kockákra vágva": "1|Zeller|kis, apró kockákra vágva",
    "4 dkg szilva": "4 dkg|szilva|",
    "700 g bőr nélküli, vastagabb lazacfilé": "700 g|bőr nélküli, vastagabb lazacfilé|",
    "240g wholewheat fusilli": "240 g|wholewheat fusilli|",
    "2 x 250g pouches wholegrain rice": "500 g|wholegrain rice|",
    "400g can chopped tomatoes": "1 tin|chopped tomatoes|400 g",
    "2 x 400g tins of plum tomatoes, drained": "2 tins|plum tomatoes|drained, 400 g each",
    "1-1½ tsp chilli flakes to taste": "1.5 tsp|chilli flakes|to taste",
    "2 ½ tbsp honey": "2.5 tbsp|honey|",
    "small bunch of chives snipped": "1 bunch|chives|small, snipped",
    "½ a bunch of rosemary (10g)": "1/2 bunch|rosemary|10g",
    "¼ of a red cabbage": "1/4|red cabbage|",
    "6 garlic cloves, finely chopped": "6 cloves|garlic|finely chopped",
    "1 sprigs thyme": "1 sprig|thyme|",
    "optional: 10g dried porcini mushrooms": "10 g|dried porcini mushrooms|optional",
    "500 g / 1 lb chicken mince (ground chicken)": "500 g|chicken mince|ground chicken",
    "a 4 cm piece of ginger": "4 cm|ginger|",
    "1 lb potatoes": "455 g|potatoes|",
    "extra virgin olive oil": "|extra virgin olive oil|",
    "olive oil for drizzling": "|olive oil|for drizzling",
    "250g fresh or frozen peas": "250 g|fresh or frozen peas|",
    "150g chicken breast, thinly sliced": "150 g|chicken breast|thinly sliced",
    "skinless, boneless chicken breasts": "|skinless, boneless chicken breasts|",
}

GRAPH = {"@context": "https://schema.org", "@graph": [
    {"@type": "WebPage", "name": "Hústekercs"},
    {"@type": ["Recipe", "NewsArticle"], "name": "Zöldborsóleves &amp; galuska | Példa.hu", "recipeYield": ["4", "4 adag"],
     "image": [{"@type": "ImageObject", "url": "https://kep.pelda.hu/negyzet.jpg", "width": 1200, "height": 1200},
               {"@type": "ImageObject", "url": "/kep/negyharom.jpg", "width": 1200, "height": 900},
               {"@type": "ImageObject", "url": "https://kep.pelda.hu/szeles.jpg", "width": 1200, "height": 675}],
     "recipeIngredient": ["50 dkg Zöldborsó", "2 szál Sárgarépa karikázva", "1 l Víz", "LEVESBETÉT", "A galuskához:", "1 db Tojás", "só és bors ízlés szerint"],
     "recipeInstructions": [{"@type": "HowToSection", "name": "Leves", "itemListElement": [
         {"@type": "HowToStep", "text": "A borsót <b>megmossuk</b>, a répát karikára vágjuk."}, {"@type": "HowToStep", "text": "Vízben puhára főzzük."}]},
         {"@type": "HowToSection", "name": "Galuska", "itemListElement": [{"@type": "HowToStep", "text": "A tojást a liszttel kikeverjük, és a levesbe szaggatjuk."}]}]},
    {"@type": "Recipe", "name": "Másik", "recipeIngredient": ["1 alma"]}]}


def page(body="", head=""):
    return f"<!DOCTYPE html><html lang='hu'><head><title>Leves - Példa</title>{head}</head><body>{body}</body></html>"


class LineTests(unittest.TestCase):
    def test_cups_and_squares_are_units(self):
        from music_web.recipe_lines import read_line
        for line, name, amount in (("1.5 csésze liszt", "liszt", "1.5 csésze"), ("2 kocka étcsokoládé", "étcsokoládé", "2 kocka"), ("2 squares dark chocolate", "dark chocolate", "2 squares")):
            with self.subTest(line=line):
                self.assertEqual([(entry["name"], entry["amount"]) for entry in read_line(line)], [(name, amount)])

    def test_lines_as_the_sites_write_them(self):
        for text, expected in LINES.items():
            with self.subTest(text):
                self.assertEqual("|".join((entry := read_line(text)[0])[key] for key in ("amount", "name", "note")), expected)

    def test_headings_are_left_out_and_salt_and_pepper_are_two(self):
        self.assertEqual([read_line(text) for text in ("MARINADE", "A töltelékhez:", "", "Sauce (optional):")], [[], [], [], []])
        self.assertEqual([entry["name"] for entry in read_line("só és bors ízlés szerint")], ["só", "bors"])
        self.assertEqual([entry["name"] for entry in read_line("Sea salt and freshly ground black pepper")], ["Sea salt", "freshly ground black pepper"])

    def test_a_site_that_writes_every_name_large_gets_small_ones(self):
        self.assertEqual([entry["name"] for entry in read_lines(["2 dl Tej", "1 db Tojás", "1 tk Só"])], ["tej", "tojás", "só"])
        self.assertEqual([entry["name"] for entry in read_lines(["2 tbsp Dijon mustard", "1 egg", "salt"])], ["Dijon mustard", "egg", "salt"])


class PageTests(unittest.TestCase):
    def test_published_data(self):
        recipe = read_page(page(head=f"<script type='application/ld+json'>{json.dumps(GRAPH)}</script>"), URL)
        self.assertEqual((recipe["title"], recipe["portions"], recipe["picture"]), ("Zöldborsóleves & galuska", 4, "https://www.pelda.hu/kep/negyharom.jpg"))
        self.assertEqual([entry["name"] for entry in recipe["ingredients"]], ["zöldborsó", "sárgarépa", "víz", "tojás", "só", "bors"])
        self.assertEqual(recipe["notes"].split("\n"), ["Leves: A borsót megmossuk, a répát karikára vágjuk.", "Vízben puhára főzzük.",
                                                      "Galuska: A tojást a liszttel kikeverjük, és a levesbe szaggatjuk."])

    def test_broken_data_and_the_list_on_the_page(self):
        """Street Kitchen: empty published lists, the heading twice, and three boxes to a line."""
        def row(*parts):
            return "<div><input type='checkbox'/><div>" + "".join(f"<div>{part}</div>" for part in parts) + "</div></div>"
        body = ("<h1>Káposzta</h1><div><h3>Elkészítés</h3><p>2 óra 55 perc</p></div><p>Az igazi téli étel, amiben nincs semmi felesleges, csak káposzta és hús.</p>"
                "<div><h3>Hozzávalók</h3><button>-</button><div>négy főre</div></div><div><h5></h5>" + row("2<!-- --> ek", "sertészsír") + row("2 fej", "vöröshagyma", "(130 g/fej)")
                + row("", "só") + "</div><div><h5>A tálaláshoz</h5>" + row("200 g", "tejföl") + "</div>"
                "<h3>Elkészítés</h3><ol><li><p><span>A hagymát finomra vágjuk.</span></p></li><li><p>A zsíron üvegesre pároljuk, majd megsózzuk.</p></li></ol><h3>Kapcsolódó receptek</h3><ol><li>Valami egészen más étel</li></ol>")
        data = json.dumps({"@type": "Recipe", "name": "Káposzta | Konyha", "recipeIngredient": [], "recipeInstructions": None, "image": {"@id": "https://kep.hu/a.webp/#primaryimage"}})
        recipe = read_page(page(body, f"<script type='application/ld+json'>{{ nem json</script><script type='application/ld+json'>{data}</script><meta property='og:image' content='https://kep.hu/a.webp'>"), URL)
        self.assertEqual([(entry["amount"], entry["name"], entry["note"]) for entry in recipe["ingredients"]],
                         [("2 ek", "sertészsír", ""), ("2 fej", "vöröshagyma", "130 g/fej"), ("", "só", ""), ("200 g", "tejföl", "")])
        self.assertEqual((recipe["title"], recipe["portions"], recipe["picture"]), ("Káposzta", 4, "https://kep.hu/a.webp"))
        self.assertEqual(recipe["notes"].split("\n"), ["A hagymát finomra vágjuk.", "A zsíron üvegesre pároljuk, majd megsózzuk."])

    def test_marked_values_in_the_page(self):
        body = ("<div itemscope itemtype='http://schema.org/Recipe'><h1>Rakott krumpli</h1><span itemprop='recipeYield'>6 személyre</span><ul>"
                "<li itemprop='ingredients'><span>1 kg</span> <span>krumpli</span></li><li itemprop='ingredients'>5 db tojás</li></ul>"
                "<h2>Elkészítés:</h2><p>A krumplit héjában megfőzzük, meghámozzuk és felkarikázzuk.</p><p>Rétegezzük a tojással, és pirosra sütjük.</p></div>")
        recipe = read_page(page(body), URL)
        self.assertEqual((recipe["title"], recipe["portions"], [(entry["amount"], entry["name"]) for entry in recipe["ingredients"]]),
                         ("Rakott krumpli", 6, [("1 kg", "krumpli"), ("5", "tojás")]))
        self.assertEqual(len(recipe["notes"].split("\n")), 2)

    def test_an_old_page_with_lines_in_one_paragraph(self):
        body = ("<h2>Palacsinta</h2><p><b>Hozzávalók 6 személyre:</b></p><p>20 dkg liszt<br>2 tojás<br>3 dl tej<br>csipet só</p>"
                "<p><b>Elkészítés:</b></p><p>Mindent simára keverünk, és fél órát pihentetjük a tésztát.</p>")
        data = page(body, "<meta charset='iso-8859-2'><meta property='og:title' content='Palacsinta - pelda.hu'>").encode("iso-8859-2")
        recipe = read_page(decode(data, "text/html"), URL)
        self.assertEqual((recipe["title"], recipe["portions"], [entry["name"] for entry in recipe["ingredients"]], recipe["notes"]),
                         ("Palacsinta", 6, ["liszt", "tojás", "tej", "só"], "Mindent simára keverünk, és fél órát pihentetjük a tésztát."))

    def test_a_page_without_a_recipe_still_names_itself(self):
        recipe = read_page(page("<p>Üdv a konyhámban!</p>", "<meta property='og:title' content='Tejszínes tészta 1 perc alatt'><meta property='og:image' content='/a.jpg'>"), URL)
        self.assertEqual(recipe, {"title": "Tejszínes tészta 1 perc alatt", "portions": 4, "ingredients": [], "notes": "", "picture": "https://www.pelda.hu/a.jpg"})
        self.assertEqual(read_page("", URL)["title"], "")

    def test_portions(self):
        for value, expected in ((4, 4), ("4", 4), (["8", "8 szelet"], 8), ("4 főre", 4), ("négy főre", 4), ("Serves 4 to 6", 4), ("4-6 servings", 4),
                                ("Makes enough for 2 adults + 2 children", 4), ("Makes 24 cookies", None), ("1 db 26 cm-es tortaforma", None), ("", None),
                                (None, None), (0, None), ({"@type": "QuantitativeValue", "value": 3}, 3)):
            with self.subTest(value):
                self.assertEqual(portions_of(value), expected)

    def test_steps_in_every_form(self):
        self.assertEqual(steps_of("Főzzük puhára.Ezután szűrjük le.<br>Tálaljuk."), ["Főzzük puhára.", "Ezután szűrjük le.", "Tálaljuk."])
        self.assertEqual(steps_of(["Egy.", {"@type": "HowToStep", "name": "Kettő."}, None, {"text": ""}]), ["Egy.", "Kettő."])


class LinkTests(unittest.TestCase):
    def test_links_as_people_paste_them(self):
        for text, expected in (("https://www.nosalty.hu/recept/a?utm_source=x&id=5#lepesek", "https://www.nosalty.hu/recept/a?id=5"),
                               ("Nézd meg ezt: https://pelda.hu/leves. Finom!", "https://pelda.hu/leves"), ("www.pelda.hu/leves", "https://www.pelda.hu/leves"),
                               ("pelda.hu", "https://pelda.hu"), ("krumplileves", None), ("Dr. Oetker", None), ("", None), ("https://", None)):
            with self.subTest(text):
                self.assertEqual(link_of(text), expected)

    def test_only_the_public_web_is_reached(self):
        def answers(address):
            return lambda host, port, type=0: [(2, 1, 6, "", (address, port))]
        with patch.object(http.client, "HTTPConnection", side_effect=AssertionError("a connection was opened")):
            for address in ("127.0.0.1", "192.168.0.10", "10.0.0.5", "172.16.3.4", "169.254.169.254", "100.64.1.2", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::5", "::ffff:192.168.0.10"):
                with self.subTest(address), patch("socket.getaddrinfo", answers(address)), self.assertRaises(public_fetch.Refused):
                    public_fetch.fetch("https://pelda.hu/leves", 1000)
            with patch("socket.getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("93.184.216.34", 80)), (2, 1, 6, "", ("192.168.0.10", 80))]), self.assertRaises(public_fetch.Refused):
                public_fetch.fetch("http://pelda.hu/", 1000)
            with patch("socket.getaddrinfo", answers("93.184.216.34")):
                for link in ("file:///etc/passwd", "ftp://pelda.hu/a", "http://pelda.hu:8080/", "http://nev:jelszo@pelda.hu/", "https://"):
                    with self.subTest(link), self.assertRaises(public_fetch.Refused):
                        public_fetch.fetch(link, 1000)


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.asked.append((self.path, dict(self.headers)))
        status, headers, data = self.server.pages.get(self.path, (404, {}, b""))
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


class FetchTests(unittest.TestCase):
    """The download itself, against a server on this computer that stands in for pelda.hu."""
    def setUp(self):
        self.site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        self.site.pages, self.site.asked = {}, []
        threading.Thread(target=self.site.serve_forever, daemon=True).start()
        self.addCleanup(self.site.server_close)
        self.addCleanup(self.site.shutdown)
        real = public_fetch.connect

        def connect(url, timeout):
            if urllib.parse.urlsplit(url).hostname == "pelda.hu":
                return http.client.HTTPConnection("127.0.0.1", self.site.server_port, timeout=timeout)
            return real(url, timeout)
        patcher = patch.object(public_fetch, "connect", connect)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_page_after_a_redirect_with_accents_in_its_address(self):
        text = page("<h1>Főzelék</h1><h2>Hozzávalók</h2><ul><li>1 kg tök</li><li>2 dl tejföl</li></ul>").encode()
        self.site.pages = {"/f%C5%91zel%C3%A9k?a=1": (301, {"Location": "/uj"}, b""), "/uj": (200, {"Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip"}, gzip.compress(text))}
        recipe = read_link("http://pelda.hu/főzelék?a=1")[0]
        self.assertEqual((recipe["title"], len(recipe["ingredients"]), recipe["source"]), ("Főzelék", 2, "http://pelda.hu/főzelék?a=1"))
        self.assertNotIn("FamilyHub", str(self.site.asked), "the site does not learn who asks")
        self.assertEqual(self.site.asked[0][1]["Host"], "pelda.hu")

    def test_what_is_refused(self):
        big = gzip.compress(b"x" * 3_000_000)
        self.site.pages = {"/kor": (302, {"Location": "/kor"}, b""), "/bent": (302, {"Location": "http://192.168.0.10/"}, b""), "/tiltott": (403, {}, b"no"),
                           "/nagy": (200, {"Content-Type": "text/html", "Content-Encoding": "gzip"}, big), "/kep": (200, {"Content-Type": "image/png"}, b"\x89PNG")}
        for path, error in (("/kor", public_fetch.Refused), ("/bent", public_fetch.Refused), ("/tiltott", public_fetch.Status), ("/nincs", public_fetch.Status), ("/kep", public_fetch.Refused)):
            with self.subTest(path), self.assertRaises(error):
                read_link("http://pelda.hu" + path)
        with self.assertRaises(ValueError):
            public_fetch.fetch("http://pelda.hu/nagy", 1_000_000)
        self.assertEqual(len(public_fetch.fetch("http://pelda.hu/nagy", 3_000_000)[2]), 3_000_000)
        self.assertLess(len(big), 10_000)


if __name__ == "__main__":
    unittest.main()
