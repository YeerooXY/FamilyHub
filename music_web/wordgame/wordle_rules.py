"""Daily Our Word rules: word lists, marks, clues, grading and the statistics derived from finished games."""
import hashlib
from collections import Counter, defaultdict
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


@lru_cache(maxsize=2)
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


def legal_guesses(clues):
    pool = allowed_guesses()
    return frozenset(word for word in pool if keep_clues(word, clues)) if clues else pool


@lru_cache(maxsize=128)
def analyze_guesses(guesses, answer):
    candidates = allowed_guesses() | {answer}
    remaining = []
    grades = []
    verdict = None
    hard_history = hard_clue_history(guesses, answer)
    for index, guess in enumerate(guesses):
        before = len(candidates)
        clues = hard_history[index] if hard_history else None
        grades.append(grade_guess(tuple(sorted(candidates)), guess, answer, MAX_GUESSES - index, clues))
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


def feedback_groups(guess, candidates):
    groups = defaultdict(int)
    for index, candidate in enumerate(candidates):
        groups[tuple(marks_for(guess, candidate))] |= 1 << index
    return groups


def information(guess, candidates):
    sizes = (group.bit_count() for group in feedback_groups(guess, candidates).values())
    return log2(len(candidates)) - sum(size * log2(size) for size in sizes) / len(candidates)


@lru_cache(maxsize=256)
def information_baseline(candidates, clues):
    # A deterministic sample keeps opening analysis bounded on the result request.
    sample = candidates[::max(1, (len(candidates) + 255) // 256)]
    letters = Counter(letter for word in candidates for letter in set(word))
    pool = legal_guesses(clues) | set(candidates)
    shortlist = sorted(pool, key=lambda word: (-sum(letters[c] for c in set(word)), word))[:96]
    if len(candidates) <= 256:
        shortlist = set(shortlist) | set(candidates)
    best = max(shortlist, key=lambda word: (information(word, sample), word in candidates, word))
    return best, information(best, sample), sample


def grade_guess(candidates, guess, answer, turns, clues=None):
    """Grade a guess by what it did: a win by the odds it beat, any other guess by how many words it left."""
    count = len(candidates)
    if guess == answer:
        # Most solves come from 5-20 words left; more than 20 is a lucky hit, and more than 200 one of the luckiest
        # there is (DIODE in two, 13 Dec 2026).
        return ("legendary" if count > LEGENDARY else "brilliant" if count > 20 else "great" if count > 5 else "best"), None
    if guess in EASTER_EGGS:
        return EASTER_EGGS[guess], None
    if count == 1:
        return ("miss" if turns > 1 else "blunder"), answer
    # Picking one of a few words that differ in one letter is a roll of the dice, not a blunder (owner, 13 Dec 2026).
    if guess in candidates and coin_flip(candidates):
        return "dice", None
    marks = marks_for(guess, answer)
    left = sum(marks_for(guess, word) == marks for word in candidates)
    share = left / count
    if turns == 1:
        return ("miss" if guess in candidates else "blunder"), None
    if count >= 1000 and (left < 10 or share <= 0.015):
        return "brilliant", None
    if turns == MAX_GUESSES and guess in BOOK_OPENERS and share > 0.06:
        return "book", None
    for limit, grade in ((0.06, "excellent"), (0.15, "good")):
        if share <= limit:
            return grade, None
    better, best_information, sample = information_baseline(candidates, clues)
    # A guess as informative as the best possible one was only unlucky; never suggest a word it could not beat.
    if guess == better or information(guess, sample) >= best_information - 0.05:
        return "good", None
    for limit, grade in ((0.35, "inaccuracy"), (0.6, "mistake")):
        if share <= limit:
            return grade, better
    return "blunder", better


def review(guesses, answer, guess_times=None):
    remaining, verdict, grades, hard_rules = analyze_guesses(tuple(guesses), answer)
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
