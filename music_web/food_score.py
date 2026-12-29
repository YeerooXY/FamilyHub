"""How nutritious a food is, A to E (29 Dec 2026): the public points of the 2023 Nutri-Score, for 100 g or 100 ml.

The figures of a dish are often estimates, so the letter is a guide. A food without the needed figures has none."""

ENERGY = [335 * step for step in range(1, 11)]  # kJ
SUGAR = (3.4, 6.8, 10, 14, 17, 20, 24, 27, 31, 34, 37, 41, 44, 48, 51)
FAT = range(1, 11)
SALT = [.2 * step for step in range(1, 21)]
FIBRE, PROTEIN = (3, 4.1, 5.2, 6.3, 7.4), (2.4, 4.8, 7.2, 9.6, 12, 14, 17)
DRINK_ENERGY, DRINK_SUGAR, DRINK_PROTEIN = (30, 90, 150, 210, 240, 270, 300, 330, 360, 390), (.5, 2, 3.5, 5, 6, 7, 8, 9, 10, 11), (1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3)
WORTH = {"A": 5, "B": 4, "C": 3, "D": 2, "E": 1}


def points(value, steps):
    return sum(value > step + 1e-9 for step in steps)


def letter(limits, total):
    return next((name for name, limit in zip("ABCD", limits) if total <= limit), "E")


def score(values, grams, drink=False, sweetened=False, plants=0):
    """The letter for a food whose values are those of `grams`, or None. plants is the percentage of fruit, vegetables and pulses."""
    if not grams or grams <= 0 or any(values.get(key) is None for key in ("kcal", "protein", "sugar", "saturated", "salt")):
        return None
    of = {key: (values.get(key) or 0) * 100 / grams for key in ("kcal", "protein", "sugar", "saturated", "fibre", "salt")}
    energy = of["kcal"] * 4.184
    if energy < 1 and not drink:
        return None  # creatine and pre-workout: nothing to rate
    if drink:
        if energy < 1 and not sweetened:
            return "A"  # water, plain tea
        bad = points(energy, DRINK_ENERGY) + points(of["sugar"], DRINK_SUGAR) + points(of["saturated"], FAT) + points(of["salt"], SALT) + 4 * sweetened
        good = points(of["protein"], DRINK_PROTEIN) + points(of["fibre"], FIBRE) + (6 if plants > 80 else 4 if plants > 60 else 2 if plants > 40 else 0)
        return letter((-99, 2, 6, 9), bad - good)
    bad = points(energy, ENERGY) + points(of["sugar"], SUGAR) + points(of["saturated"], FAT) + points(of["salt"], SALT)
    good = points(of["fibre"], FIBRE) + (5 if plants > 80 else 2 if plants > 60 else 1 if plants > 40 else 0)
    if bad < 11:
        good += points(of["protein"], PROTEIN)
    return letter((0, 2, 10, 18), bad - good)
