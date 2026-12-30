"""Foods that somebody combined into one (30 Dec 2026): a sandwich of bread, butter, ham and cheese.

A set is an ordinary food, one portion of it, that also keeps its parts: [{food, amount}]. Its figures are always worked out from
them here, so changing one part changes the whole. A part with the amount 0 was left out this time."""
import json

from .food_score import WORTH

MOST = 12
KEYS = ("kcal", "protein", "carbs", "fat", "sugar", "saturated", "fibre", "salt")


def flat(entries):
    """The parts of [(food, amount)]; a set among them brings its own parts."""
    parts = []
    for food, amount in entries:
        if food.get("parts"):
            parts += [{"food": part["food"], "amount": round(part["amount"] * amount / food["amount"], 2)} for part in food["parts"] if part["amount"]]
        else:
            parts.append({"food": food, "amount": amount})
    return parts


def letter(eaten):
    """Each part's letter counts as much as its calories, as in a meal."""
    graded = [(max(food["values"]["kcal"] * by, 1), WORTH[food["score"]]) for food, by in eaten if food.get("score") in WORTH]
    weight = sum(kcal for kcal, _ in graded)
    return {worth: name for name, worth in WORTH.items()}[int(sum(kcal * worth for kcal, worth in graded) / weight + .5)] if weight else None


def made(name, parts, **where):
    """The set as a food. A figure that one part does not know is unknown for the whole."""
    eaten = [(part["food"], part["amount"] / part["food"]["amount"]) for part in parts if part["amount"]]

    def total(read):
        known = [(read(food), by) for food, by in eaten]
        return None if any(value is None for value, _ in known) else round(sum(value * by for value, by in known), 1)
    values = {key: total(lambda food, key=key: food["values"].get(key)) for key in KEYS}
    grams = total(lambda food: food.get("grams"))
    main = max(eaten, key=lambda one: one[0]["values"]["kcal"] * one[1])[0]
    alike = {(food["place"], food["brand"]) for food, _ in eaten}
    place, brand = alike.pop() if len(alike) == 1 else ("home", "")
    return {"name": name, "place": place, "brand": brand, "icon": main["icon"], "unit": "portion", "amount": 1, "values": values,
            "grams": grams, "cost": total(lambda food: food.get("cost")), "plants": 0, "about": any(food.get("about") for food, _ in eaten), "rough": False,
            "drink": all(food.get("drink") for food, _ in eaten), "sweetened": any(food.get("sweetened") for food, _ in eaten), "score": letter(eaten), "parts": parts, **where}


def changed(food, amounts):
    """The set with other amounts of its parts, or None when they do not belong to it."""
    parts = food.get("parts")
    if not parts or len(amounts) != len(parts) or not any(amounts):
        return None
    return made(food["name"], [{**part, "amount": amount} for part, amount in zip(parts, amounts)], place=food["place"], brand=food["brand"], **({"hu": food["hu"]} if food.get("hu") else {}))


def renew(db, id, food, now):
    """Somebody corrected a food: the sets it is part of count with the new figures. The diary's past stays as it was."""
    for other, data in db.execute("SELECT id, data FROM foods WHERE data LIKE '%\"parts\"%'").fetchall():
        whole = json.loads(data)
        if not any(part["food"].get("id") == id and part["food"]["unit"] == food["unit"] for part in whole.get("parts") or ()):
            continue
        parts = [{**part, "food": {"id": id, **food}} if part["food"].get("id") == id and part["food"]["unit"] == food["unit"] else part for part in whole["parts"]]
        fresh = changed({**whole, "parts": parts}, [part["amount"] for part in parts])
        db.execute("UPDATE foods SET data = ?, updated = ? WHERE id = ?", (json.dumps(fresh), now, other))
