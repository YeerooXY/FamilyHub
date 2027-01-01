"""Special days: what an administrator chooses for a day, and what the family sees of it."""
from datetime import timedelta
from pathlib import Path
from unittest import skipIf
from unittest.mock import Mock, patch

from music_web.wordgame import word_explanations as explanations
from music_web.wordgame import wordle
from tests import test_word_explanations as words
from tests import test_wordle
from tests.test_music_web import Base

DAY, TOMORROW, LATER = words.DAY, words.DAY + timedelta(days=1), words.DAY + timedelta(days=2)


class SpecialDayTests(Base):
    fetch, explain, ready = (getattr(words.WordExplanationTests, name) for name in ("fetch", "explain", "ready"))
    put, upload = words.WordExplanationTests.put, words.WordExplanationTests.upload
    apple_picture = words.WordExplanationTests.apple_picture
    selected, guess = test_wordle.DailyWordTests.selected, test_wordle.DailyWordTests.guess
    administrator = test_wordle.ChosenWordTests.administrator

    def setUp(self):
        self.sources, self.answers = {}, {day: "grape" for day in (DAY, TOMORROW, LATER)}
        self.extra = {"FAMILY_PROFILES": True, "ADMIN_USERS": ["sample-a"], "WORDLE_DAILY_ANSWER": lambda day: self.answers[day],
                      "WORDLE_EXPLANATION_FETCH": Mock(side_effect=self.fetch), "WORDLE_HUNGARIAN_FETCH": Mock(return_value=b"{}")}
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))
        self.enterContext(patch.object(explanations, "sleep"))

    def chosen(self, client, name):
        return self.go(client, "GET", f"{words.OVERRIDES}/picture", query_string={"name": name})

    def test_the_first_day_that_can_change_is_today_until_somebody_opens_its_puzzle(self):
        admin, token = self.administrator()
        listed = self.go(admin, "GET", words.OVERRIDES)
        self.assertEqual((listed.json, listed.cache_control.no_store), (dict(overrides={}, first=DAY.isoformat()), True))
        # Trying tomorrow's puzzle opens nothing.
        self.go(admin, "POST", "/api/wordle/preview", headers={"X-CSRFToken": token}, json=dict(date=TOMORROW.isoformat(), guesses=[]))
        player, _ = self.selected("sample-b")
        self.go(player, "GET", "/api/wordle/today")
        self.assertEqual(self.go(admin, "GET", words.OVERRIDES).json["first"], TOMORROW.isoformat())
        saved = self.put(admin, token, date=TOMORROW.isoformat(), word="lunda").json
        self.assertEqual(saved, dict(overrides={TOMORROW.isoformat(): "lunda"}, first=TOMORROW.isoformat()))
        self.assertEqual(self.put(admin, token, date=DAY.isoformat(), word="lunda").status_code, 409)

    @skipIf(explanations.Image is None, "Pillow is unavailable")
    def test_a_new_picture_replaces_the_old_one_only_when_the_day_is_saved(self):
        admin, token = self.administrator()
        player, _ = self.selected("sample-b")
        folder = Path(self.ws) / ".wordle-pictures"
        first = self.upload(admin, token, TOMORROW, words.png()).json["picture"]
        self.assertRegex(first, rf"^{TOMORROW}-[0-9a-f]{{8}}\.jpg$")
        self.assertEqual(self.upload(admin, token, TOMORROW, words.png()).json["picture"], first)
        self.put(admin, token, date=TOMORROW.isoformat(), word="lunda", picture=first)
        self.put(admin, token, date=LATER.isoformat(), word="lunda", picture=first)
        before = (folder / first).read_bytes()
        second = self.upload(admin, token, TOMORROW, words.png(40, 30)).json["picture"]
        third = self.upload(admin, token, TOMORROW, words.png(30, 40)).json["picture"]
        self.assertEqual(len({first, second, third}), 3)
        self.assertEqual((folder / first).read_bytes(), before)

        photo = self.chosen(admin, second)
        self.assertEqual((photo.status_code, photo.mimetype, photo.cache_control.no_store), (200, "image/jpeg", True))
        self.assertEqual(photo.data, (folder / second).read_bytes())
        self.assertEqual(self.chosen(player, second).status_code, 403)
        self.assertEqual(self.chosen(self.app.test_client(), second).status_code, 401)
        for name in ("", "missing.jpg", "../.wordle-overrides.json", "..", f"{second}."):
            self.assertEqual(self.chosen(admin, name).status_code, 404, name)

        # The later day still uses the first picture; the one nobody chose goes.
        self.put(admin, token, date=TOMORROW.isoformat(), word="lunda", picture=second)
        self.assertEqual({path.name for path in folder.iterdir()}, {first, second})
        # Back to the normal word: the picture stays, so that this can be undone.
        self.assertEqual(self.put(admin, token, date=TOMORROW.isoformat(), word=None).json["overrides"],
                         {LATER.isoformat(): dict(word="lunda", picture=first)})
        self.assertEqual(self.chosen(admin, second).status_code, 200)

    def test_one_text_in_either_language_is_enough(self):
        admin, token = self.administrator()
        player, player_token = self.selected("sample-b")
        self.put(admin, token, date=DAY.isoformat(), word="lunda", meaning_hu="Családi szó.")
        self.guess(player, player_token, "lunda", count=0)
        self.assertEqual(self.explain(player, DAY).json["meanings"],
                         [dict(part_of_speech="", definition_en="Családi szó.", definition_hu=None, language="hu")])

    @skipIf(explanations.Image is None, "Pillow is unavailable")
    def test_what_the_administrator_leaves_out_comes_from_the_dictionary(self):
        self.apple_picture()
        admin, token = self.administrator()
        player, _ = self.selected("sample-b")
        picture = self.upload(admin, token, TOMORROW, words.png()).json["picture"]
        self.put(admin, token, date=DAY.isoformat(), word="apple")
        self.put(admin, token, date=TOMORROW.isoformat(), word="apple", phonetic="/own/", picture=picture)
        self.put(admin, token, date=LATER.isoformat(), word="apple", meaning_en="Our tree.")
        self.day.return_value = LATER + timedelta(days=1)
        plain = self.ready(player, DAY)
        self.assertEqual((plain["word"], plain["special"], plain["phonetic"]), ("apple", True, "/test/"))
        self.assertEqual(plain["meanings"][0]["definition_en"], "A common, round fruit.")
        partly = self.explain(player, TOMORROW).json
        self.assertEqual((partly["phonetic"], partly["meanings"]), ("/own/", plain["meanings"]))
        self.assertEqual((partly["picture"]["credit"], plain["picture"]["credit"]), ("Image: FamilyHub", "Image: Wikipedia"))
        # A text of its own stands alone: the dictionary's picture may show something else.
        own = self.explain(player, LATER).json
        self.assertEqual((own["phonetic"], own["picture"], own["meanings"]),
                         (None, None, [dict(part_of_speech="", definition_en="Our tree.", definition_hu=None)]))
