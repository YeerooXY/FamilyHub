"""Fitness entry kinds for lifting sessions, saved cardio programs, finished cardio runs and sessions done elsewhere."""

DAYS = ("push", "pull", "legs", "upper", "full", "arms", "core")
SPORTS = ("cycling", "walking", "running", "swimming", "hiking", "ball", "yoga", "other")
EFFORTS = ("easy", "moderate", "hard")
HEART = ("bpm_avg", "bpm_max", "bpm_line")


def _number(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def _int(value, low, high):
    return type(value) is int and low <= value <= high


def _text(value, low, high):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not low <= len(value) <= high or any("\ud800" <= char <= "\udfff" for char in value):
        return None
    return value


def _keys(data, required, optional=()):
    return isinstance(data, dict) and set(required) <= set(data) <= set(required) | set(optional)


def _list(value, high):
    return value if isinstance(value, list) and 1 <= len(value) <= high else None


def _heart(data):
    """Whether the optional heart rate is valid: the average and the highest together, in beats per minute."""
    if not any(key in data for key in HEART):
        return True
    return (_int(data.get("bpm_avg"), 25, 250) and _int(data.get("bpm_max"), data["bpm_avg"], 250)
            and ("bpm_line" not in data or _heart_line(data["bpm_line"], data["bpm_max"])))


def _heart_line(line, highest):
    """Whether a heart rate over time is valid: seconds and beats per minute in turn, in order; 0 beats mark a gap in the readings."""
    if _list(line, 480) is None or len(line) % 2 or not all(_int(second, 0, 43200) for second in line[::2]):
        return False
    return line[::2] == sorted(line[::2]) and all(bpm == 0 and type(bpm) is int or _int(bpm, 25, highest) for bpm in line[1::2])


def clean_lift(data):
    """One exercise in one session: its sets with weight, repetitions, reps in reserve, the warm-up flag and optionally how
    long the set took (seconds), when it was logged (at, Unix seconds) and what was planned for it (goal_kg, goal_reps and
    goal_max for a range of reps), whether the sets are timed (reps and goal_reps then hold seconds, up to ten minutes), whether the lifter marked the day as a strong one or a light one, the workout it belonged to and the heart rate during it."""
    if not _keys(data, ("exercise", "sets"), ("note", "strong", "light", "day", "timed", *HEART)) or not feeling(data) or not _heart(data) or data.get("day", "push") not in DAYS:
        return None
    exercise, sets = _text(data["exercise"], 1, 60), _list(data["sets"], 30)
    if exercise is None or sets is None or type(data.get("timed", False)) is not bool:
        return None
    most = 600 if data.get("timed") else 100
    for item in sets:
        if not _keys(item, ("kg", "reps", "rir", "warmup"), ("seconds", "at", "goal_kg", "goal_reps", "goal_max")) or type(item["warmup"]) is not bool:
            return None
        if not (_number(item["kg"], 0, 500) and _int(item["reps"], 0, most) and _int(item["rir"], -1, 10)):
            return None
        # How long the set took, from its start to Set done.
        if "seconds" in item and not _int(item["seconds"], 1, 3600):
            return None
        # When the set was logged, so a personal record keeps its exact time (2001 to 2100).
        if "at" in item and not _int(item["at"], 1_000_000_000, 4_102_444_800):
            return None
        if not _goal(item, most):
            return None
    result = {"exercise": exercise, "sets": sets}
    if "note" in data:
        note = _text(data["note"], 0, 200)
        if note is None:
            return None
        result["note"] = note
    return {**result, **{key: data[key] for key in ("strong", "light", "day", "timed", *HEART) if key in data}}


def _goal(item, most):
    """Whether a set's optional plan is valid: a weight and reps together, and a highest rep count no lower than the reps."""
    if "goal_kg" not in item and "goal_reps" not in item:
        return "goal_max" not in item
    return (_number(item.get("goal_kg"), 0, 500) and _int(item.get("goal_reps"), 0, most)
            and ("goal_max" not in item or _int(item["goal_max"], item["goal_reps"], most)))


def feeling(data):
    """Whether the optional strong and light marks are valid: true or false, and never both true."""
    marks = [data[key] for key in ("strong", "light") if key in data]
    return all(type(mark) is bool for mark in marks) and marks != [True, True]


def clean_program(data):
    """A saved cardio program: a name and timed blocks with speed and incline."""
    if not _keys(data, ("name", "blocks")):
        return None
    name, blocks = _text(data["name"], 1, 40), _list(data["blocks"], 40)
    if name is None or blocks is None:
        return None
    for block in blocks:
        if not _keys(block, ("seconds", "kmh", "incline"), ("repeats",)):
            return None
        if not (_int(block["seconds"], 10, 14400) and _number(block["kmh"], 0.5, 25) and _number(block["incline"], 0, 15)):
            return None
        # A section with repeats alternates with the next one, so the last section cannot carry it.
        if "repeats" in block and (not _int(block["repeats"], 2, 20) or block is blocks[-1]):
            return None
    return {"name": name, "blocks": blocks}


def clean_cardio(data):
    """A finished cardio run: name, duration, estimated energy, body weight used, whether it ended early and optionally the heart rate."""
    if not _keys(data, ("name", "seconds", "kcal", "kg", "stoppedEarly"), HEART) or not _heart(data):
        return None
    name = _text(data["name"], 0, 40)
    if name is None or type(data["stoppedEarly"]) is not bool:
        return None
    if not (_int(data["seconds"], 1, 43200) and _number(data["kcal"], 0, 20000) and _number(data["kg"], 20, 300)):
        return None
    return {**data, "name": name}


def clean_activity(data):
    """A session done outside the plan, such as a bike ride: the sport, how long, how hard, estimated energy and optionally the distance."""
    if not _keys(data, ("sport", "seconds", "effort", "kcal"), ("km",)) or data["sport"] not in SPORTS or data["effort"] not in EFFORTS:
        return None
    if not (_int(data["seconds"], 60, 43200) and _number(data["kcal"], 0, 20000)):
        return None
    if "km" in data and not (_number(data["km"], 0, 1000) and data["km"] > 0):
        return None
    return data
