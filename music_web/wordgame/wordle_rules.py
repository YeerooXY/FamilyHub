"""Daily Our Word rules: word lists, marks, clues, grading and the statistics derived from finished games."""
import hashlib
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from math import log2
from pathlib import Path
from zoneinfo import ZoneInfo


WORD_LENGTH = 5
MAX_GUESSES = 6
ACTIVITY_TIMEOUT = 12
TIME_CHECKPOINT = 4
DATA = Path(__file__).parents[1] / "wordle_data"
ONE_DAY = timedelta(days=1)
PLAYER_WINDOW = timedelta(days=7)
BUDAPEST = "Europe/Budapest"


@lru_cache(maxsize=4)
def words(name):
    return tuple((DATA / f"{name}.txt").read_text(encoding="ascii").split())


@lru_cache(maxsize=1)
def accepted_guesses():
    return frozenset(words("guesses"))


@lru_cache(maxsize=1)
def extra_guesses():
    return frozenset(words("extra_guesses"))


def allowed_guesses():
    # Every word the game accepts, the rarer extra words included; grading counts all of them as possible.
    return accepted_guesses() | extra_guesses()


@lru_cache(maxsize=1)
def hard_answers():
    # Extra hard free play: every word the original Wordle accepts and the everyday ones, without offensive words.
    return frozenset(words("hard_answers"))


def current_day():
    return datetime.now(ZoneInfo(BUDAPEST)).date()


def next_reset(day):
    return datetime.combine(day + ONE_DAY, time.min, ZoneInfo(BUDAPEST)).astimezone(timezone.utc).isoformat()


def choose_answer(day, seed):
    # Match Our Word's deterministic household deck and daily indexing.
    deck = list(words("answers"))
    state = int.from_bytes(hashlib.sha256(f"{seed}:en:5".encode()).digest()[:4], "little") or 1
    for index in range(len(deck) - 1, 0, -1):
        state ^= (state << 13) & 0xffffffff
        state ^= state >> 17
        state ^= (state << 5) & 0xffffffff
        slot = state % (index + 1)
        deck[index], deck[slot] = deck[slot], deck[index]
    return deck[(day - date(1970, 1, 1)).days % len(deck)]


def family_opener(day, answer):
    """One first guess for the whole family each day, to see what everyone makes of it (owner, 13 Dec 2026).
    A common word without X or J, no letter three times, never the answer and never more than two letters in place."""
    deck = sorted(words("answers"))
    start = int.from_bytes(hashlib.sha256(f"opener:{day.isoformat()}".encode()).digest()[:4], "little")
    for step in range(len(deck)):
        word = deck[(start + step * 7919) % len(deck)]
        if ("x" in word or "j" in word or max(word.count(letter) for letter in word) >= 3 or word == answer
                or sum(a == b for a, b in zip(word, answer)) > 2):
            continue
        return word
    return None


def marks_for(word, answer):
    remaining = list(answer)
    marks = ["absent"] * WORD_LENGTH
    for index, letter in enumerate(word):
        if letter == remaining[index]:
            marks[index] = "correct"
            remaining[index] = None
    for index, letter in enumerate(word):
        if marks[index] == "absent" and letter in remaining:
            marks[index] = "present"
            remaining[remaining.index(letter)] = None
    return marks


EMPTY_CLUES = ("." * WORD_LENGTH, ())


def keep_clues(word, clues):
    greens, required = clues
    return all(green == "." or word[i] == green for i, green in enumerate(greens)) and all(
        word.count(letter) >= count for letter, count in required)


def add_clues(clues, guess, marks):
    greens, required = clues
    found = Counter(letter for letter, mark in zip(guess, marks) if mark != "absent")
    greens = "".join(letter if mark == "correct" else green
                     for green, letter, mark in zip(greens, guess, marks))
    return greens, tuple(sorted((Counter(dict(required)) | found).items()))


def hard_clue_history(guesses, answer):
    clues = EMPTY_CLUES
    history = []
    for guess in guesses:
        if not keep_clues(guess, clues):
            return None
        history.append(clues)
        clues = add_clues(clues, guess, marks_for(guess, answer))
    return tuple(history) if any(clues != EMPTY_CLUES for clues in history) else None


@lru_cache(maxsize=128)
def analyze_guesses(guesses, answer, opener=None):
    candidates = allowed_guesses() | {answer}
    remaining = []
    grades = []
    verdict = None
    hard_history = hard_clue_history(guesses, answer)
    for index, guess in enumerate(guesses):
        before = len(candidates)
        clues = hard_history[index] if hard_history else None
        grades.append(grade_guess(tuple(sorted(candidates)), guess, answer, MAX_GUESSES - index, clues, opener))
        if guess == answer:
            if before > 5:
                verdict = ("lucky", before)
            remaining.append(0)
            break
        if index == MAX_GUESSES - 1 and before > 1 and guess in candidates:
            verdict = ("unlucky", before)
        marks = marks_for(guess, answer)
        candidates = {candidate for candidate in candidates if marks_for(guess, candidate) == marks}
        remaining.append(len(candidates))
    return tuple(remaining), verdict, tuple(grades), hard_history is not None


BOOK_OPENERS = frozenset(("adieu", "arise", "crate", "raise", "slate", "stare", "trace"))
# Family words with their own badge whenever they are guessed (owner, 13 Dec 2026).
EASTER_EGGS = {word: word for word in ("bangi", "donut", "zebra", "ebony")}
LEGENDARY = 200
# What a guess may cost on average against the best word for that moment, in guesses: a solid choice, a fair one, a weak one.
SOLID, FAIR, WEAK = 0.25, 0.4, 0.65


@lru_cache(maxsize=8192)
def words_before_win(guesses, answer):
    """How many words still fitted the clues when the winning guess was typed: the odds the winner beat."""
    candidates = allowed_guesses() | {answer}
    for guess in guesses[:-1]:
        marks = marks_for(guess, answer)
        candidates = [word for word in candidates if marks_for(guess, word) == marks]
    return len(candidates)


def coin_flip(candidates):
    """The words still possible differ in one place only (DIVER, RIVER, LIVER): any of them is a fair pick."""
    if not 2 <= len(candidates) <= 26:
        return False
    return sum(len({word[i] for word in candidates}) == 1 for i in range(5)) >= 4


def guesses_to_go(left):
    """How many more guesses a careful player needs with this many words left, measured on real games."""
    return 1 if left <= 1 else 1.5 if left <= 2 else 1.6 + 0.19 * log2(left)


def expected_guesses(guess, words):
    """How many guesses this one and the rest take on average when each of the words is as likely to be the answer."""
    # A regular sample keeps the first guesses, with thousands of words left, quick on the result request.
    sample = words[::max(1, (len(words) + 255) // 256)]
    sizes = Counter(tuple(marks_for(guess, word)) for word in sample if word != guess)
    return 1 + sum(size * guesses_to_go(size * len(words) / len(sample)) for size in sizes.values()) / len(sample)


@lru_cache(maxsize=512)
def best_everyday_guess(words, clues):
    """The word people know that tells these words apart best, with the guesses it takes on average."""
    everyday, possible = accepted_guesses(), frozenset(words)
    letters = Counter(letter for word in words for letter in set(word))
    legal = (word for word in everyday if clues is None or keep_clues(word, clues))
    shortlist = set(sorted(legal, key=lambda word: (-sum(letters[letter] for letter in set(word)), word))[:96])
    if len(words) <= 256:
        shortlist |= everyday & possible
    return min(((round(expected_guesses(word, words), 9), word not in possible, word) for word in shortlist), default=None)


def lost_guesses(guess, candidates, clues):
    """How many guesses this one cost on average against the best everyday word, and that word.

    Playing only for the words people know is as fair as counting every accepted word, so the milder count is used.
    """
    costs = []
    for words in (candidates, tuple(word for word in candidates if word in accepted_guesses())):
        best = best_everyday_guess(words, clues) if words else None
        if best:
            costs.append((round(expected_guesses(guess, words) - best[0], 6), best[2]))
    return min(costs, default=(0, None))


def grade_guess(candidates, guess, answer, turns, clues=None, opener=None):
    """Grade a win by the odds it beat and any other guess by how many words it left.

    A guess that left many words is marked down only when another word would have done clearly better (owner, 24 Dec 2026):
    a solid choice with a poor result is unlucky, and only a guess that could not be the answer can be a blunder.
    """
    count = len(candidates)
    if guess == answer:
        # Most solves come from 5-20 words left; more than 20 is a lucky hit, and more than 200 one of the luckiest
        # there is (DIODE in two, 13 Dec 2026).
        return ("legendary" if count > LEGENDARY else "brilliant" if count > 20 else "great" if count > 5 else "best"), None
    if guess in EASTER_EGGS:
        return EASTER_EGGS[guess], None
    if count == 1:
        return ("miss" if turns > 1 else "blunder"), answer
    possible = guess in candidates
    # Picking one of a few words that differ in one letter is a roll of the dice, not a blunder (owner, 13 Dec 2026).
    if possible and coin_flip(candidates):
        return "dice", None
    if turns == 1:
        return ("unlucky" if possible else "blunder"), None
    marks = marks_for(guess, answer)
    left = sum(marks_for(guess, word) == marks for word in candidates)
    share = left / count
    if count >= 1000 and (left < 10 or share <= 0.015):
        return "brilliant", None
    # ADOBE for ABODE: every letter was right and only the order was not.
    if possible and "absent" not in marks:
        return "unlucky", None
    # TRACK left one word of 154 and settled the game (owner, 26 Dec 2026).
    if count >= 20 and left == 1:
        return "brilliant", None
    if turns == MAX_GUESSES and guess in BOOK_OPENERS and share > 0.06:
        return "book", None
    if share <= 0.06:
        return "excellent", None
    if share <= 0.15 or left == 1:
        return "good", None
    # The app picks the family's first word, so nobody is marked down for playing it.
    if turns == MAX_GUESSES and guess == opener:
        return "opener", None
    lost, better = lost_guesses(guess, candidates, clues)
    if left == count:
        return "blunder", better
    if lost <= SOLID:
        return ("good" if share <= 0.35 else "unlucky"), None
    if lost <= FAIR or share <= 0.35:
        return "inaccuracy", better
    return ("mistake" if possible or lost <= WEAK or share <= 0.6 else "blunder"), better


def review(guesses, answer, guess_times=None, opener=None):
    remaining, verdict, grades, hard_rules = analyze_guesses(tuple(guesses), answer, opener)
    result = dict(remaining=remaining, grades=[dict(kind=kind, better=better) for kind, better in grades])
    if hard_rules:
        result["hard_rules"] = True
    if guess_times:
        result["guess_times_ms"] = guess_times
    if verdict:
        result.update(outcome=verdict[0], final_options=verdict[1])
    return result


@dataclass(frozen=True)
class ActiveView:
    view: str
    day: str
    row: int
    count: int
    checkpoint: float
    seen: float
    letters: str = ""


def summarize(results, today):
    distribution = [0] * MAX_GUESSES
    won_days = set()
    best = run = 0
    prior = None
    for day, status, guesses in results:
        if status != "won":
            continue
        day = date.fromisoformat(day)
        won_days.add(day)
        distribution[guesses - 1] += 1
        run = run + 1 if prior and day - prior == ONE_DAY else 1
        best = max(best, run)
        prior = day
    current = 0
    lost_today = any(day == today.isoformat() and status == "lost" for day, status, _ in results)
    cursor = today if today in won_days or lost_today else today - ONE_DAY
    while cursor in won_days:
        current += 1
        cursor -= ONE_DAY
    return dict(played=len(results), won=len(won_days), current_streak=current,
                best_streak=best, distribution=distribution)


def followed_hard_rules(guesses, answer):
    """True when every guess reused all greens and yellows revealed so far, as Hard Mode requires."""
    clues = EMPTY_CLUES
    for guess in guesses:
        if not keep_clues(guess, clues):
            return False
        clues = add_clues(clues, guess, marks_for(guess, answer))
    return True


@dataclass(frozen=True)
class Finished:
    day: str
    status: str
    guesses: tuple
    answer: str
    active_ms: int | None
    times: tuple
    hard: bool


def round_key(result):
    """Lower wins: fewer guesses, then a game played by Hard Mode rules, then less active time.

    Breaking the Hard Mode rules only loses a tie on guesses. Counting it as an extra guess instead would let a
    five-guess Hard Mode game beat a four-guess game, which the ordinary rules allow.
    """
    return (len(result.guesses), 0 if result.hard else 1,
            result.active_ms if result.active_ms is not None else float("inf"))


def rank_round(results):
    """Rank one day's finished games: solved games by round_key, then unsolved games level at the bottom."""
    keys = {owner: (0, *round_key(result)) if result.status == "won" else (1,) for owner, result in results.items()}
    return {owner: 1 + sum(other < key for other in keys.values()) for owner, key in keys.items()}


def average(values, digits=1):
    return round(sum(values) / len(values), digits) if values else None


def member_insights(games, rounds_won, rounds_played):
    won = [game for game in games if game.status == "won"]
    guess_times = []
    slowest = None
    for game in games:
        known = [(ms, word) for ms, word in zip(game.times, game.guesses) if isinstance(ms, (int, float)) and ms >= 0]
        if known:
            guess_times.extend(ms for ms, _ in known)
            longest_guess = max(known)
            if slowest is None or longest_guess[0] > slowest["ms"]:
                slowest = dict(word=longest_guess[1], ms=int(longest_guess[0]), date=game.day)
        elif game.active_ms and game.guesses:
            guess_times.extend([game.active_ms / len(game.guesses)] * len(game.guesses))
    timed = [game for game in games if game.active_ms]
    hard = [game for game in games if game.hard]
    hard_won = sum(game.status == "won" for game in hard)
    longest = max(timed, key=lambda game: game.active_ms, default=None)
    fastest_win = min((game for game in won if game.active_ms), key=lambda game: game.active_ms, default=None)
    return dict(
        win_percent=round(100 * len(won) / len(games)) if games else None,
        average_guesses=average([len(game.guesses) for game in won]),
        hard_played=len(hard), hard_won=hard_won,
        hard_clear_percent=round(100 * hard_won / len(hard)) if hard else None,
        average_ms_per_guess=round(sum(guess_times) / len(guess_times)) if guess_times else None,
        average_ms_per_game=round(sum(game.active_ms for game in timed) / len(timed)) if timed else None,
        longest_game=dict(ms=longest.active_ms, date=longest.day) if longest else None,
        shortest_game=dict(ms=fastest_win.active_ms, date=fastest_win.day) if fastest_win else None,
        slowest_word=slowest, rounds_won=rounds_won, rounds_played=rounds_played)
