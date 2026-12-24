"""Writes tests/fixtures/wordle-grades.json: made-up Wordle games with the badge of every guess.

The server (music_web/wordgame/wordle_rules.py) and the app (FamilyHub.Client.Core/WordleGrades.cs) grade by the same rules,
and the tests of both read this file. Run it after a change to the rules, then change the other side until its test passes.
"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from music_web.wordgame import wordle_rules as rules  # noqa: E402

# Real situations worth keeping: swapped letters, a word outside the list, traps, wasted guesses, the last turn and family words.
CHOSEN = [("abode", "patch slare adobe abode"), ("diver", "slate river liver giver fiver diver"), ("agave", "slate brave quake awake agate agave"),
          ("pigon", "slate point doing pigon"), ("hedge", "slate heugh hedge"), ("crate", "crate"), ("diode", "slate diode"),
          ("fight", "slate might fight"), ("worth", "slate forty north forth worth"), ("zebra", "donut bangi ebony zebra"),
          ("nexus", "slate neigh newly nevus nexum nexus"), ("lower", "slate mower power tower rower cower"),
          ("sappy", "slate happy cappy pappy nappy sappy"), ("vroom", "slate proud groom broom froom vroom")]


def played(chance, answer):
    """A game by a player who mostly fits the clues, sometimes tries any word and sometimes repeats what is already known."""
    pool, guesses = sorted(rules.allowed_guesses() | {answer}), []
    everyday = sorted(rules.accepted_guesses())
    while len(guesses) < rules.MAX_GUESSES and (not guesses or guesses[-1] != answer):
        known = [word for word in pool if word in rules.accepted_guesses()] or pool
        luck = chance.random()
        word = chance.choice(known if luck < 0.55 else pool if luck < 0.7 else everyday)
        if word in guesses:
            continue
        guesses.append(word)
        marks = rules.marks_for(word, answer)
        pool = [other for other in pool if rules.marks_for(word, other) == marks]
    return guesses


def graded(answer, guesses, opener):
    review = rules.review(guesses, answer, opener=opener)
    return dict(answer=answer, opener=opener, guesses=guesses, left=review["remaining"],
                badges=[[grade["kind"], grade["better"]] for grade in review["grades"]])


chance = random.Random(24)
games = [graded(answer, words.split(), None) for answer, words in CHOSEN]
for number in range(70):
    answer = chance.choice(rules.words("answers"))
    guesses = played(chance, answer)
    games.append(graded(answer, guesses, guesses[0] if number % 5 == 0 else None))
lines = ",\n".join(json.dumps(game, separators=(",", ":")) for game in games)
(ROOT / "tests/fixtures/wordle-grades.json").write_text(f"[\n{lines}\n]\n", encoding="utf-8", newline="\n")
