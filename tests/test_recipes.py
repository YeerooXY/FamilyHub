"""The recipe book (24 Dec 2026): links, pictures, prices of a portion, what is at home, and the week's dinners."""
from datetime import date, timedelta
import json
import os
import struct
import time
import unittest
import zlib

from music_web import public_fetch
from music_web.ai_service import Harmful, NoAnswer
from tests import test_wordle
from tests.test_grocery_prices import LIDL, PENNY, SPAR, PriceRouteTests, fake_fetch
from tests.test_music_web import Base

LIST, RECIPES, WEEK = "/api/groceries", "/api/recipes", "/api/recipes/week"
TODAY = date.today()


def png(width, height, colour=(200, 80, 40)):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = (b"\0" + bytes(colour) * width) * height
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def size(jpeg):
    place = 2
    while jpeg[place + 1] not in (0xC0, 0xC2):
        place += 2 + struct.unpack_from(">H", jpeg, place + 2)[0]
    height, width = struct.unpack_from(">HH", jpeg, place + 5)
    return width, height


PAGE = """<html><head><meta property="og:image" content="https://kep.hu/leves.png?resize=440,230"><script type="application/ld+json">%s</script></head></html>""" % json.dumps({
    "@type": "Recipe", "name": "Karajos palacsinta", "recipeYield": "4 főre", "recipeInstructions": ["Kikeverjük a tésztát.", "Megsütjük, és a karajjal tálaljuk."],
    "recipeIngredient": ["500 g sertéskaraj csíkokra vágva", "5 db tojás", "5 dl tej", "2 dl víz", "2 ek olaj a sütéshez", "só ízlés szerint"]})
WEBSITES = {
    "https://pelda.hu/palacsinta": ("text/html; charset=utf-8", PAGE.encode()),
    "https://pelda.hu/video": ("text/html", '<html><head><title>Video</title></head><body><script>var data = {"shortDescription":"A csirk\\u00e9s t\\u00e9szta\\nf\\u00e9l kil\\u00f3 h\\u00fas"};</script></body></html>'.encode()),
    "https://pelda.hu/hirek": ("text/html", b"<html><head><title>Hirek</title></head><body><p>Semmi</p></body></html>"),
    "https://pelda.hu/film.mp4": ("video/mp4", b"\0\0\0\x18ftyp"),
    "https://kep.hu/leves.png": ("image/png", png(1600, 1200)),
}


def fake_site(url, limit, accept="text/html", seconds=15):
    if url.endswith("/zarva"):
        raise public_fetch.Status(403)
    if url.endswith("/lassu"):
        raise TimeoutError()
    if url not in WEBSITES:
        raise public_fetch.Status(404)
    return (url, *WEBSITES[url])


TOLD = {"title": "Csirkés tészta", "portions": 0, "steps": ["Kisütjük a  húst.", "", "Összeforgatjuk."], "ingredients": [
    {"name": "csirkemell", "amount": "500 g", "note": "csíkokra vágva"}, {"name": "olaj", "amount": "kevés", "note": ""}, {"name": "", "amount": "2", "note": ""}, {"name": "tejszín", "amount": "2 dl", "note": ""}]}


def fake_helper(who, instructions, text, name, form):
    if "csirkés" in text:
        return json.dumps(TOLD)
    if "lemerült" in text:
        raise NoAnswer("HTTP 429")
    if "tiltott" in text:
        raise Harmful("harmful text")
    return "limit" if "zavaros" in text else json.dumps({"title": "", "portions": 0, "ingredients": [], "steps": []})


class RecipeTests(Base):
    extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": fake_fetch, "GROCERY_PRICE_PAUSE": 0, "RECIPE_FETCH": fake_site, "RECIPE_HELPER": fake_helper}
    selected = test_wordle.DailyWordTests.selected
    put, choose = PriceRouteTests.put, PriceRouteTests.choose

    def delete(self, client, token, path):
        return self.go(client, "DELETE", path, headers={"X-CSRFToken": token})

    def recipe(self, client, token, title="Rántotta", portions=2, ingredients=(("Tojás", "5"), ("Tej", "1 dl")), **more):
        answer = self.post(client, token, RECIPES, json={"title": title, "portions": portions, "ingredients": [{"name": name, "amount": amount} for name, amount in ingredients], **more})
        self.assertEqual(answer.status_code, 201, answer.text)
        return answer.json["id"]

    def saved(self, client, recipe_id):
        return next(recipe for recipe in self.go(client, "GET", RECIPES).json["recipes"] if recipe["id"] == recipe_id)

    def names(self, client):
        return {item["name"]: item["amount"] for item in self.go(client, "GET", LIST).json["items"]}

    def test_a_link_becomes_a_recipe_with_its_picture(self):
        a, token = self.selected("sample-a")
        answer = self.post(a, token, f"{RECIPES}/read", json={"link": "Nézd: https://pelda.hu/palacsinta?utm_source=app"}).json
        recipe = answer["recipe"]
        self.assertEqual((answer["reason"], recipe["title"], recipe["portions"], recipe["source"]), (None, "Karajos palacsinta", 4, "https://pelda.hu/palacsinta"))
        self.assertEqual(recipe["ingredients"][0], {"name": "sertéskaraj", "amount": "500 g", "note": "csíkokra vágva"})
        picture = self.go(a, "GET", f"{RECIPES}/pictures/{recipe['picture']}")
        self.assertEqual((picture.mimetype, size(picture.data)), ("image/jpeg", (1280, 960)))
        self.assertEqual(size(self.go(a, "GET", f"{RECIPES}/pictures/{recipe['picture']}?small=1").data), (480, 360))

        self.assertEqual(self.post(a, token, RECIPES, json=recipe).status_code, 201)
        again = self.post(a, token, f"{RECIPES}/read", json={"link": "https://pelda.hu/palacsinta"}).json
        self.assertEqual(self.saved(a, again["saved"])["title"], "Karajos palacsinta", "a link that is already saved opens its recipe")

    def test_a_link_that_cannot_be_read_says_why(self):
        a, token = self.selected("sample-a")
        for link, reason, title in (("https://pelda.hu/zarva", "refused", ""), ("https://pelda.hu/lassu", "unreachable", ""), ("https://pelda.hu/nincs", "missing", ""),
                                    ("https://pelda.hu/film.mp4", "unreachable", ""), ("https://pelda.hu/hirek", "empty", "Hirek")):
            with self.subTest(link):
                answer = self.post(a, token, f"{RECIPES}/read", json={"link": link}).json
                self.assertEqual((answer["reason"], answer["recipe"]["title"], answer["recipe"]["ingredients"], answer["recipe"]["source"], answer["recipe"]["picture"]), (reason, title, [], link, ""))
        for link in ("krumplileves", "", None, 5):
            self.assertEqual(self.post(a, token, f"{RECIPES}/read", json={"link": link}).status_code, 400, link)

    def test_a_recipe_told_without_a_list(self):
        a, token = self.selected("sample-a")
        read = lambda **sent: self.post(a, token, f"{RECIPES}/read", json=sent)
        lines = [{"name": "csirkemell", "amount": "500 g", "note": "csíkokra vágva"}, {"name": "olaj", "amount": "", "note": "kevés"}, {"name": "tejszín", "amount": "2 dl", "note": ""}]
        answer = read(text="A tegnapi csirkés tészta\nfél kiló csirkemell, tejszín").json
        self.assertEqual((answer["reason"], answer["recipe"]), (None, {"title": "Csirkés tészta", "portions": 4, "ingredients": lines, "notes": "Kisütjük a húst.\nÖsszeforgatjuk.", "source": "", "picture": ""}))
        self.assertEqual(self.post(a, token, RECIPES, json=answer["recipe"]).status_code, 201)
        page = read(link="https://pelda.hu/video").json
        self.assertEqual((page["reason"], page["recipe"]["ingredients"], page["recipe"]["source"]), (None, lines, "https://pelda.hu/video"), "the text under a video")
        for text, reason in (("Boldog új évet mindenkinek!\nHolnap találkozunk.", "none"), ("Paprikás\nlemerült", "unread"), ("Paprikás\nzavaros", "unread"), ("Paprikás\ntiltott", "none")):
            answer = read(text=text).json
            self.assertEqual((answer["reason"], answer["recipe"]["notes"], answer["recipe"]["ingredients"]), (reason, text, []), "nothing that was pasted is lost")
        self.assertEqual(read(text="Ezt nézd meg! https://pelda.hu/palacsinta").json["recipe"]["title"], "Karajos palacsinta", "a shared link with words around it")
        for text in ("", " ", 5, "x" * 12001):
            self.assertEqual(read(text=text).status_code, 400)

    def test_typed_lines_are_read_like_a_page(self):
        a, token = self.selected("sample-a")
        answer = self.post(a, token, RECIPES, json={"title": "Lecsó", "portions": 4, "notes": "", "ingredients": [
            "1,5 kg paprika, felkarikázva", "A tetejére:", "2 fej hagyma finomra vágva", "SONKA", " 1 csipet  só", "só és bors", {"name": "Zsír", "amount": "2 ek", "note": ""}]})
        self.assertEqual(answer.status_code, 201, answer.text)
        read = [("paprika", "1.5 kg", "felkarikázva"), ("hagyma", "2 fej", "finomra vágva"), ("SONKA", "", ""), ("só", "1 csipet", ""), ("só", "", ""), ("bors", "", ""), ("Zsír", "2 ek", "")]
        self.assertEqual([(entry["name"], entry["amount"], entry["note"]) for entry in answer.json["recipe"]["ingredients"]], read)
        self.assertEqual(answer.json["recipe"], self.saved(a, answer.json["id"]), "the answer is the recipe as it was saved")
        changed = self.put(a, token, f"{RECIPES}/{answer.json['id']}", json={"title": "Lecsó", "portions": 4, "notes": "", "ingredients": ["2 kg paprika"]})
        self.assertEqual(changed.json["recipe"]["ingredients"], [{"name": "paprika", "amount": "2 kg", "note": ""}])
        for lines in (["x" * 301], ["só és bors"] * 31, ["1 tojás"] * 61, [5]):
            self.assertEqual(self.post(a, token, RECIPES, json={"title": "Lecsó", "portions": 4, "ingredients": lines}).status_code, 400, lines[0])

    def test_an_older_app_keeps_what_it_does_not_know(self):
        a, token = self.selected("sample-a")
        picture = self.post(a, token, f"{RECIPES}/pictures", data=png(300, 500), content_type="image/png").json["picture"]
        recipe_id = self.post(a, token, RECIPES, json={"title": "Leves", "portions": 4, "notes": "Megfőzzük.", "source": "https://pelda.hu/leves", "picture": picture,
                                                       "ingredients": [{"name": "Répa", "amount": "2", "note": "karikázva"}, {"name": "Só", "amount": "", "note": ""}]}).json["id"]
        self.put(a, token, f"{RECIPES}/{recipe_id}", json={"title": "Répaleves", "portions": 4, "notes": "Megfőzzük.", "ingredients": [{"name": "répa", "amount": "3"}, {"name": "Krumpli", "amount": "2"}]})
        recipe = self.saved(a, recipe_id)
        self.assertEqual((recipe["title"], recipe["source"], recipe["picture"]), ("Répaleves", "https://pelda.hu/leves", picture))
        self.assertEqual(recipe["ingredients"], [{"name": "répa", "amount": "3", "note": "karikázva"}, {"name": "Krumpli", "amount": "2"}])
        self.put(a, token, f"{RECIPES}/{recipe_id}", json={"title": "Répaleves", "portions": 4, "source": "", "picture": "", "ingredients": [{"name": "répa", "amount": "3", "note": ""}]})
        recipe = self.saved(a, recipe_id)
        self.assertEqual((recipe["source"], recipe["picture"], recipe["ingredients"][0]["note"]), ("", "", ""), "this version clears them on purpose")
        saved = self.post(a, token, RECIPES, json={"title": "Régi vázlat", "portions": 4, "picture": "0" * 64, "ingredients": ["1 tojás"]})
        self.assertEqual((saved.status_code, saved.json["recipe"]["picture"]), (201, ""), "a picture that is gone does not stop the recipe")

    def test_recipes_that_are_refused(self):
        a, token = self.selected("sample-a")
        for change in ({"source": "javascript:alert(1)"}, {"source": "https://a b"}, {"picture": "../../config"}, {"notes": "x" * 8001}, {"portions": 0},
                       {"ingredients": [{"name": "Só", "amount": "", "note": "x" * 81}]}, {"ingredients": [{"name": "Só", "price": 5}]}):
            with self.subTest(list(change)):
                answer = self.post(a, token, RECIPES, json={"title": "Leves", "portions": 4, "ingredients": [], **change})
                self.assertEqual(answer.status_code, 400)

    def test_pictures_are_converted_and_unused_ones_go(self):
        a, token = self.selected("sample-a")
        pictures = self.app.extensions["recipe_book"][1]
        for data in (b"<svg onload=alert(1)>", b"\x89PNG\r\n\x1a\nbroken", b""):
            self.assertEqual(self.post(a, token, f"{RECIPES}/pictures", data=data, content_type="image/png").status_code, 400)
        kept, lost = (self.post(a, token, f"{RECIPES}/pictures", data=png(200, 100, colour), content_type="image/png").json["picture"] for colour in ((1, 200, 3), (200, 1, 3)))
        self.recipe(a, token, picture=kept)
        for path in pictures.folder.iterdir():
            os.utime(path, (time.time() - 31 * 86400,) * 2)
        self.post(a, token, f"{RECIPES}/pictures", data=png(100, 100), content_type="image/png")
        self.assertEqual((pictures.has(kept), pictures.has(lost), len(list(pictures.folder.iterdir()))), (True, False, 4))
        self.assertEqual(self.go(a, "GET", f"{RECIPES}/pictures/{lost}").status_code, 404)
        self.assertEqual(self.go(self.app.test_client(), "GET", f"{RECIPES}/pictures/{kept}").status_code, 401)

    def test_a_portion_costs_what_it_uses_and_shopping_costs_whole_packs(self):
        a, token = self.selected("sample-a")
        dish = self.recipe(a, token, "Karaj", 4, (("Sertéskaraj", "500 g"), ("Tojás", "2"), ("Tej", "5 dl"), ("Víz", "2 dl"), ("Só", ""), ("Oregánó", "1 tk")))
        half = self.recipe(a, token, "Tojásos lazac", 2, (("Tojás", "2"), ("Lazacfilé", "400 g")))
        with_more = self.recipe(a, token, "Tejes", 2, (("Tej", "1 l"), ("Vaníliarúd", "8")))
        self.assertEqual(self.go(a, "GET", f"{RECIPES}/prices").json, {"prices": {}}, "no shops, no prices")
        self.choose(a, token, LIDL, PENNY, SPAR)
        prices = self.go(a, "GET", f"{RECIPES}/prices").json["prices"]
        # Penny: 500 g of pork at 1169 a kilo, two of ten eggs at 749, half a litre of milk at 295.
        self.assertEqual(prices[dish], {"cost": round((584.5 + 149.8 + 147.5) / 4), "whole": True})
        self.assertNotIn(half, prices, "most of this dish has no price")
        self.assertEqual(prices[with_more], {"cost": 148, "whole": False})

        page = self.go(a, "GET", f"{RECIPES}/{dish}/prices?portions=8&skip=2").json
        self.assertEqual((page["items"]["0"][PENNY]["cost"], page["items"]["1"][LIDL]["cost"], page["items"]["2"][LIDL]["cost"]), (1169, 499, 295))
        self.assertEqual((page["pair"]["total"], page["portion"]), (1169 + 499, prices[dish]), "milk at home is not in the total; the portion is the card's")
        self.assertEqual(self.go(a, "GET", f"{RECIPES}/{'0' * 32}/prices").status_code, 404)

    def test_what_is_at_home_is_remembered_for_the_family(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        first = self.recipe(a, token, "Palacsinta", 4, (("Liszt", "20 dkg"), ("Tej", "3 dl"), ("Langyos víz", "2 dl")))
        self.assertEqual(self.saved(a, first)["home"], [2], "water comes from the tap")
        for name in ("liszt", "TEJ "):
            self.put(a, token, f"{RECIPES}/home", json={"name": name, "home": True})
        second = self.recipe(b, other, "Bukta", 4, (("Élesztő", "2 dkg"), ("LISZT", "50 dkg"), ("tej", "2 dl")))
        self.assertEqual((self.saved(b, second)["home"], self.saved(b, first)["home"]), ([1, 2], [0, 1, 2]))
        book = self.app.extensions["recipe_book"][0]
        with book.connect() as db:
            left = {name: (until - time.time()) / 86400 for name, until in db.execute("SELECT name, until FROM at_home")}
            self.assertTrue(59 < left["liszt"] < 61 and 2 < left["tej"] < 4, left)
            db.execute("UPDATE at_home SET until = 5 WHERE name = 'tej'")
        self.assertEqual(self.saved(a, second)["home"], [1], "milk does not stay at home for ever")
        self.put(a, token, f"{RECIPES}/home", json={"name": "Liszt", "home": False})
        self.put(a, token, f"{RECIPES}/home", json={"name": "langyos víz", "home": False})
        self.assertEqual(self.saved(a, first)["home"], [])
        self.assertEqual(self.put(a, token, f"{RECIPES}/home", json={"name": "Liszt", "home": 1}).status_code, 400)

    def test_the_week_is_bought_once(self):
        a, token = self.selected("sample-a")
        eggs = self.recipe(a, token, "Rántotta", 2, (("Tojás", "4"), ("Vöröshagyma", "1 fej"), ("Só", "")))
        meat = self.recipe(a, token, "Karaj", 4, (("Sertéskaraj", "1 kg"), ("vöröshagyma", "2"), ("Víz", "1 dl")))
        days = [(TODAY + timedelta(days=offset)).isoformat() for offset in range(9)]
        first = self.post(a, token, WEEK, json={"day": days[0], "recipe": eggs, "portions": 4}).json["id"]
        self.post(a, token, WEEK, json={"day": days[0], "recipe": meat, "portions": 4})
        self.post(a, token, WEEK, json={"day": days[8], "recipe": meat, "portions": 4})
        self.put(a, token, f"{RECIPES}/home", json={"name": "só", "home": True})
        week = self.go(a, "GET", f"{WEEK}?from={days[0]}").json
        self.assertEqual(([(dinner["day"], dinner["recipe"], dinner["portions"]) for dinner in week["dinners"]], week["to_add"]), ([(days[0], eggs, 4), (days[0], meat, 4)], 3))
        self.choose(a, token, LIDL, PENNY)
        prices = self.go(a, "GET", f"{WEEK}/prices?from={days[0]}").json
        self.assertEqual({row["name"]: row["amount"] for row in prices["rows"]}, {"Tojás": "8", "Vöröshagyma": "4 fej", "Sertéskaraj": "1 kg"})
        self.assertEqual(prices["pair"]["total"], 499 + 1169)

        self.assertEqual(self.post(a, token, f"{WEEK}/add?from={days[0]}").json["added"], 3)
        self.assertEqual(self.names(a), {"Tojás": "8", "Vöröshagyma": "4 fej", "Sertéskaraj": "1 kg"})
        self.assertEqual((self.post(a, token, f"{WEEK}/add?from={days[0]}").json["added"], self.go(a, "GET", f"{WEEK}?from={days[0]}").json["to_add"]), (0, 0), "nothing twice")
        self.put(a, token, f"{WEEK}/{first}", json={"portions": 6})
        self.assertEqual(self.post(a, token, f"{WEEK}/add?from={days[0]}").json["added"], 2)
        self.assertEqual((self.names(a)["Tojás"], self.names(a)["Vöröshagyma"]), ("12", "5 fej"), "only the two portions more")

        self.put(a, token, f"{WEEK}/{first}", json={"recipe": meat})
        dinner = self.go(a, "GET", f"{WEEK}?from={days[0]}").json["dinners"][0]
        self.assertEqual((dinner["recipe"], dinner["portions"], dinner["added"]), (meat, 6, 0), "another dish is not on the list yet")
        self.assertEqual(self.delete(a, token, f"{WEEK}/{first}").status_code, 200)
        self.assertEqual(self.delete(a, token, f"{WEEK}/{first}").status_code, 404)
        self.delete(a, token, f"{RECIPES}/{meat}")
        self.assertEqual(self.go(a, "GET", f"{WEEK}?from={days[0]}").json["dinners"], [], "a deleted recipe leaves the plan")

    def test_plans_that_are_refused(self):
        a, token = self.selected("sample-a")
        dish = self.recipe(a, token)
        day = TODAY.isoformat()
        for plan, status in (({"day": "holnap", "recipe": dish, "portions": 2}, 400), ({"day": None, "recipe": dish, "portions": 2}, 400), ({"day": day, "recipe": dish, "portions": 0}, 400),
                             ({"day": (TODAY + timedelta(days=90)).isoformat(), "recipe": dish, "portions": 2}, 400), ({"day": day, "recipe": "0" * 32, "portions": 2}, 404), ({"day": day, "recipe": "x", "portions": 2}, 400)):
            with self.subTest(plan):
                self.assertEqual(self.post(a, token, WEEK, json=plan).status_code, status)
        ids = [self.post(a, token, WEEK, json={"day": day, "recipe": dish, "portions": 2}) for _ in range(5)]
        self.assertEqual([answer.status_code for answer in ids], [201] * 4 + [409])
        self.assertEqual(self.put(a, token, f"{WEEK}/{ids[0].json['id']}", json={"recipe": "0" * 32}).status_code, 404)
        self.assertEqual(self.put(a, token, f"{WEEK}/{ids[0].json['id']}", json={"day": day}).status_code, 400)
        self.assertEqual(self.go(a, "GET", f"{WEEK}?from=ma").status_code, 400)
        self.assertEqual(self.go(self.app.test_client(), "GET", f"{WEEK}?from={day}").status_code, 401)


del PriceRouteTests


if __name__ == "__main__":
    unittest.main()
