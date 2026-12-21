"""Creates a shared Fitness workout place from members' saved equipment and, with --link, points their setups at it.

Run on the server as the service user, with the service stopped or idle:
    python3 scripts/seed-fitness-place.py --state /var/lib/familyhub-music/state --name "Home gym" \
        --from ACCOUNT_ID ACCOUNT_ID [--link] [--dry-run]

The place takes the union of the members' equipment, exercises and dumbbells and the first member's ladders and bar.
Writing a new setup entry (a new id at a later time) keeps each member's earlier setup in their history.
"""
import argparse
import json
import sqlite3
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from music_web.fitness import PLACES_OWNER  # noqa: E402
from music_web.fitness_profile import clean_place, clean_setup  # noqa: E402


def latest_setup(db, owner):
    row = db.execute("SELECT data FROM entries WHERE owner = ? AND kind = 'setup' ORDER BY at DESC, id LIMIT 1", (owner,)).fetchone()
    if row is None:
        raise SystemExit(f"{owner} has no saved setup")
    return json.loads(row[0])


def merged(name, setups):
    first = setups[0]
    equipment = sorted({item for setup in setups for item in setup.get("equipment", [])})
    groups = {group for setup in setups for group in setup["exercises"]}
    exercises = {group: sorted({name for setup in setups for name in setup["exercises"].get(group, [])}) for group in sorted(groups)}
    place = {"name": name, "equipment": equipment, "exercises": exercises}
    if "ladders" in first:
        place["ladders"] = first["ladders"]
    kits = [setup["kit"] for setup in setups if "kit" in setup]
    if kits:
        kit = dict(kits[0])
        dumbbells = {}
        for other in kits:
            for weight, count in other.get("dumbbells", {}).items():
                dumbbells[weight] = max(dumbbells.get(weight, 0), count)
        kit["dumbbells"] = dict(sorted(dumbbells.items(), key=lambda item: float(item[0])))
        place["kit"] = kit
    cleaned = clean_place(place)
    if cleaned is None:
        raise SystemExit("The merged place does not pass the server's checks")
    return cleaned


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--from", dest="members", nargs="+", required=True)
    parser.add_argument("--link", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    db = sqlite3.connect(Path(args.state) / ".fitness.sqlite3")
    existing = [row for row in db.execute("SELECT id, data FROM entries WHERE owner = ? AND kind = 'place'", (PLACES_OWNER,))
                if json.loads(row[1]).get("name") == args.name]
    if existing:
        raise SystemExit(f"A place called {args.name} already exists ({existing[0][0]})")
    setups = [latest_setup(db, member) for member in args.members]
    place = merged(args.name, setups)
    place_id = uuid.uuid4().hex
    now = int(time.time())
    print(f"place {place_id}: {place['name']}, equipment {', '.join(place['equipment'])}, "
          f"{sum(len(names) for names in place['exercises'].values())} exercises")
    links = []
    if args.link:
        for member, setup in zip(args.members, setups):
            linked = clean_setup({**setup, "place": place_id})
            if linked is None:
                raise SystemExit(f"{member}'s setup does not pass the server's checks with the place")
            links.append((member, uuid.uuid4().hex, linked))
            print(f"link {member}")
    if args.dry_run:
        return
    with db:
        db.execute("INSERT INTO entries VALUES (?, ?, ?, ?, ?)", (PLACES_OWNER, place_id, "place", now, json.dumps(place, separators=(",", ":"))))
        for member, entry_id, linked in links:
            db.execute("INSERT INTO entries VALUES (?, ?, ?, ?, ?)", (member, entry_id, "setup", now, json.dumps(linked, separators=(",", ":"))))
    print("saved")


if __name__ == "__main__":
    main()
