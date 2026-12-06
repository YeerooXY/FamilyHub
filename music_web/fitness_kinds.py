"""Fitness entry kinds for lifting sessions, saved cardio programs and finished cardio runs."""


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


def clean_lift(data):
    """One exercise in one session: its sets with weight, repetitions, reps in reserve and the warm-up flag."""
    if not _keys(data, ("exercise", "sets"), ("note",)):
        return None
    exercise, sets = _text(data["exercise"], 1, 60), _list(data["sets"], 30)
    if exercise is None or sets is None:
        return None
    for item in sets:
        if not _keys(item, ("kg", "reps", "rir", "warmup")) or type(item["warmup"]) is not bool:
            return None
        if not (_number(item["kg"], 0, 500) and _int(item["reps"], 0, 100) and _int(item["rir"], 0, 10)):
            return None
    result = {"exercise": exercise, "sets": sets}
    if "note" in data:
        note = _text(data["note"], 0, 200)
        if note is None:
            return None
        result["note"] = note
    return result


def clean_program(data):
    """A saved cardio program: a name and timed blocks with speed and incline."""
    if not _keys(data, ("name", "blocks")):
        return None
    name, blocks = _text(data["name"], 1, 40), _list(data["blocks"], 40)
    if name is None or blocks is None:
        return None
    for block in blocks:
        if not _keys(block, ("seconds", "kmh", "incline")):
            return None
        if not (_int(block["seconds"], 10, 14400) and _number(block["kmh"], 0.5, 25) and _number(block["incline"], 0, 15)):
            return None
    return {"name": name, "blocks": blocks}


def clean_cardio(data):
    """A finished cardio run: name, duration, estimated energy, body weight used and whether it ended early."""
    if not _keys(data, ("name", "seconds", "kcal", "kg", "stoppedEarly")):
        return None
    name = _text(data["name"], 0, 40)
    if name is None or type(data["stoppedEarly"]) is not bool:
        return None
    if not (_int(data["seconds"], 1, 43200) and _number(data["kcal"], 0, 20000) and _number(data["kg"], 20, 300)):
        return None
    return {**data, "name": name}
