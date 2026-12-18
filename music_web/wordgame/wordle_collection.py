"""Every different word each player has guessed, daily and free play, as a collection to fill (owner, 17 Dec 2026).

The words come from the saved games, so the collection needs no table of its own and nothing to migrate. Counts are
taken against the word list of the moment: a word dropped from the list stops counting and comes back if it returns.
"""
import json
from threading import Lock

from .wordle_rules import allowed_guesses, words


class GuessedWords:
    def __init__(self):
        self.lock = Lock()
        self.found = {}  # profile -> {word: when it was first guessed}, ISO dates and times compare as text

    def add(self, profile, guesses, when):
        with self.lock:
            seen = self.found.setdefault(profile, {})
            for word in guesses:
                if word not in seen or when < seen[word]:
                    seen[word] = when

    def load(self, daily_rows, practice_rows):
        """daily_rows: (profile, day, guesses JSON); practice_rows: (profile, finished_at, guesses JSON)."""
        for profile, when, raw in (*daily_rows, *practice_rows):
            try:
                guesses = json.loads(raw)
            except ValueError:
                continue
            if isinstance(guesses, list):
                self.add(profile, [word for word in guesses if isinstance(word, str)], when)

    def family_words(self, family):
        """Every word anyone in the family has guessed."""
        with self.lock:
            return set().union(*(self.found.get(owner, {}).keys() for owner in family))

    def summary(self, profile, family, past_answers):
        """The player's words, oldest first, with the family's count; past_answers keeps special-day words in."""
        dictionary = allowed_guesses() | frozenset(words("answers")) | frozenset(past_answers)
        with self.lock:
            mine = sorted((when, word) for word, when in self.found.get(profile, {}).items() if word in dictionary)
            everyone = set().union(*(self.found.get(owner, {}).keys() for owner in {*family, profile}))
        return dict(words=[word for _, word in mine], count=len(mine),
                    family=len(everyone & dictionary), total=len(dictionary))
