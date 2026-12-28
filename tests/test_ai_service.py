import io
import json
from pathlib import Path
import tempfile
import unittest
from datetime import datetime, timezone
import urllib.error

from music_web import ai_service
from music_web.ai_service import AiService, Harmful, NoAnswer

FORM = {"type": "object", "properties": {}, "required": [], "additionalProperties": False}


def answer(text="{}", status="completed", kind="output_text", tokens=(1000, 200)):
    return {"status": status, "usage": {"input_tokens": tokens[0], "output_tokens": tokens[1]},
            "output": [{"type": "reasoning"}, {"type": "message", "content": [{"type": kind, "text": text, "refusal": "no"}]}]}


class AiServiceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder, self.sent, self.reply, self.flagged = Path(folder.name), [], answer(), False
        (self.folder / "key").write_text("sk-test\n", "ascii")
        self.now = datetime(2026, 12, 30, 12, tzinfo=timezone.utc)
        self.ai = self.service()

    def service(self):
        ai = AiService({"WORKSPACE": str(self.folder), "STATE_DIR": str(self.folder), "OPENAI_KEY_FILE": str(self.folder / "key")}, self.send)
        ai.ledger.now = lambda: self.now
        return ai

    def send(self, path, data, key):
        self.sent.append((path, data, key))
        if path == "moderations":
            return {"results": [{"flagged": self.flagged}]}
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    def ask(self, who="anna", text="fél kiló liszt"):
        return self.ai.ask(who, "Read it.", text, "recipe", FORM)

    def spent(self):
        return json.loads((self.folder / ".ai-spending.json").read_text())["spent"]

    def test_an_answer_and_what_it_cost(self):
        self.reply = answer('{"title":"x"}')
        self.assertEqual(self.ask(), '{"title":"x"}')
        self.assertEqual([path for path, *_ in self.sent], ["moderations", "responses"])
        data = self.sent[1][1]
        self.assertFalse(data["store"])
        self.assertNotIn("tools", data)
        self.assertEqual([part["role"] for part in data["input"]], ["system", "user"])
        self.assertNotIn("anna", json.dumps(self.sent))
        self.assertAlmostEqual(self.spent(), 1000 * .10 + 200 * .50)
        self.assertNotIn("anna", (self.folder / ".ai-spending.json").read_text())

    def test_harmful_text_never_reaches_the_model(self):
        self.flagged = True
        with self.assertRaises(Harmful):
            self.ask()
        self.assertEqual([path for path, *_ in self.sent], ["moderations"])
        self.assertEqual(self.spent(), 0)

    def test_refused_and_cut_answers(self):
        self.reply = answer(kind="refusal")
        with self.assertRaises(Harmful):
            self.ask()
        self.reply = answer(status="incomplete")
        with self.assertRaisesRegex(NoAnswer, "unfinished"):
            self.ask()
        self.assertAlmostEqual(self.spent(), 2 * (1000 * .10 + 200 * .50))  # both were paid for

    def test_the_month_ends_at_its_amount_and_starts_again(self):
        self.reply = answer(tokens=(0, 400_000))
        for _ in range(5):
            self.ask()
        self.ai = self.service()  # a restart forgets nothing
        self.sent.clear()
        with self.assertRaisesRegex(NoAnswer, "month"):
            self.ask()
        self.assertEqual(self.sent, [])
        self.now = datetime(2027, 1, 1, tzinfo=timezone.utc)
        self.assertEqual(self.ask(), "{}")

    def test_one_person_has_a_daily_number(self):
        for _ in range(ai_service.PERSON):
            self.ask()
        with self.assertRaisesRegex(NoAnswer, "today"):
            self.ask()
        self.ask("bela")
        self.now = datetime(2026, 12, 31, 12, tzinfo=timezone.utc)
        self.ask()

    def test_a_lost_connection_keeps_the_amount_counted(self):
        self.reply = TimeoutError()
        with self.assertRaisesRegex(NoAnswer, "TimeoutError"):
            self.ask()
        self.assertGreater(self.spent(), 1000)
        self.reply = urllib.error.HTTPError("https://x", 401, "sk-test", {}, io.BytesIO(b"sk-test"))
        with self.assertRaises(NoAnswer) as caught:
            self.ask()
        self.assertEqual(str(caught.exception), "HTTP 401")

    def test_no_key_and_a_damaged_record_ask_nothing(self):
        (self.folder / ".ai-spending.json").write_text("{")
        with self.assertRaisesRegex(NoAnswer, "record"):
            self.ask()
        (self.folder / "key").unlink()
        with self.assertRaisesRegex(NoAnswer, "no key"):
            self.ask()
        self.assertEqual(self.sent, [])


if __name__ == "__main__":
    unittest.main()
