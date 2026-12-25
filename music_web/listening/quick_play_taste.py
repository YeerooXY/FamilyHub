"""Style-locked Quick play selection for one listener."""

import math
import re
import random
from collections import Counter, defaultdict

from ..library.genres import genre_key, genre_label, most_common_genre
from .quick_play import MAX_SONGS, language_filter, matches, order, rank_choices, recording_language
from ..library.song_facts import artist_key

# From my taste: the share of each queue part taken from the listener's most-played artists; the rest is other artists.
OWN_SHARE = .6
# From my taste: an artist somebody heard this often counts as familiar. Once in a Christmas playlist does not.
FAMILIAR_PLAYS = 5


def track_artist(track):
    return artist_key(track.get("channel", ""))


def credited(track):
    """Every artist credited on a song, so a featured artist's songs count for her too."""
    names = re.split(r"\s*(?:,|&| x | feat\.?\s| ft\.?\s)\s*", track.get("channel", "") or "", flags=re.I)
    return {key for name in names if (key := artist_key(name))}


def track_style(track):
    return genre_key(track.get("genre"))


def style_weights(votes):
    remaining = {key: sum(labels.values()) for key, labels in votes.items()}
    if not remaining:
        return {"": 1.0}
    minimum = min(.2, .5 / len(remaining))  # with many styles, one stray song never gets as much as the main style
    shares = {}
    while remaining:
        budget = 1 - sum(shares.values())
        total = sum(remaining.values())
        small = [key for key, weight in remaining.items() if budget * weight / total < minimum]
        if not small:
            return {**shares, **{key: budget * weight / total for key, weight in remaining.items()}}
        for key in small:
            shares[key] = minimum
            del remaining[key]
    return shares


def take_turns(bucket):
    """Reorders songs so artists alternate: taking the first N then gives every artist an equal share."""
    groups = {}
    for track in bucket:
        groups.setdefault(track_artist(track), []).append(track)
    turns = []
    while groups:
        for artist in list(groups):
            turns.append(groups[artist].pop())
            if not groups[artist]:
                del groups[artist]
    return turns


def main_styles(own):
    """An artist's styles: those with at least a fifth of its tagged songs, so one stray tag is no style."""
    total = sum(own.values())
    return {style for style, count in own.items() if 5 * count >= total}


def near_artists(library, played, preferred):
    """The listener's own artists, those who share a song with one of them, and those heard several times."""
    near, heard = set(preferred), Counter()
    for track in library:
        names = credited(track)
        if names & preferred:
            near |= names
        if row := played.get(track.get("id")):
            heard.update(dict.fromkeys(names, row.get("completes", row.get("plays", 0))))
    return near | {name for name, plays in heard.items() if plays >= FAMILIAR_PLAYS}


def pick(library, history, *, artists, reference_tracks, new_share, new_artists, new_songs,
         genres, languages, era, year, artist_languages, exclude, seed, only_picked=False, extras=None, limit=MAX_SONGS):
    references = set(reference_tracks)
    preferred = {artist_key(name) for name in artists}
    preferred.update(track_artist(track) for track in library if track["id"] in references)
    preferred.discard("")
    explicit = bool(preferred)
    played, near = history["recordings"], None
    if not artists and not references and not genres:
        _, ranked = rank_choices(library, history)
        preferred = {artist_key(row["name"]) for row in ranked}
        if preferred:
            near = near_artists(library, played, preferred)
    only_picked = only_picked and explicit

    votes, artist_styles, own_votes = defaultdict(Counter), defaultdict(dict), defaultdict(Counter)
    for track in library:
        style, artist = track_style(track), track_artist(track)
        artist_styles[artist].setdefault(style, genre_label(track.get("genre")))
        if credited(track) & preferred and style not in ("", "unsorted"):
            own_votes[artist][style] += 1
    for track in library:
        style = track_style(track)
        if credited(track) & preferred and style in main_styles(own_votes[track_artist(track)]):
            votes[style][genre_label(track.get("genre"))] += 1
    weights = style_weights(votes)
    styles = [{"genre": most_common_genre(votes[key]), "share": round(100 * weight, 2)}
              for key, weight in sorted(weights.items(), key=lambda item: (-item[1], item[0])) if key]

    if only_picked or near:
        # The artists decide: show the styles, but do not lock the queue to them.
        votes, weights = defaultdict(Counter), {"": 1.0}
    genres = {genre_key(genre) for genre in genres} - {"", "unsorted"}
    languages = language_filter(languages)
    seen = set(exclude)
    # Other artists only fill in when they sing in the picked artists' language(s): Hungarian picks get Hungarian filler.
    spoken = Counter(recording_language(track, artist_languages) for track in library if credited(track) & preferred)
    seed_languages = {code for code, count in spoken.items() if 5 * count >= sum(spoken.values())} if explicit else set()
    pools = {style: [[], [], [], []] for style in weights}
    strangers = []

    def collect(track, release_year, language, close=False):
        identifier, artist, style = track.get("id"), track_artist(track), track_style(track)
        if not identifier or identifier in seen:
            return
        picked = bool(credited(track) & preferred)
        if votes and style not in weights:
            if not picked:
                return
            style = next(iter(weights))  # a picked artist's untagged or off-style song is never dropped by the lock
        if not picked and seed_languages and language not in seed_languages:
            return
        if preferred and (only_picked or not votes and not near) and not picked:
            return
        new = identifier not in played or track.get("saved") is False
        if new and (not new_songs or not new_artists and not picked):
            return
        if not matches(track, genres=genres, languages=languages, era=era, artists=(),
                       outside_artists=True, year=release_year, language=language):
            return
        if near and not close:
            if not new and played[identifier].get("score", 1) <= 0:
                return  # skipped more often than heard
            if not credited(track) & near:
                strangers.append((track, release_year, language))
                return
        bucket = 2 * new + (not picked)
        pools[style if votes else ""][bucket].append({**track, "new": new})
        seen.add(identifier)

    for track in library:
        collect(track, year(track["id"]) if era else None, recording_language(track, artist_languages))
    complete = True
    if extras and new_songs:
        candidates = [track for buckets in pools.values() for bucket in buckets for track in bucket]
        rows, complete = extras(sorted(candidates, key=lambda track: track_artist(track) not in preferred))
        for track in rows:
            # Radio results lack a genre. Only use an unambiguous genre from the recording artist's library songs.
            observed = artist_styles[track_artist(track)]
            if (votes or genres) and len(observed) != 1:
                continue
            genre = next(iter(observed.values()), "") if votes or genres else ""
            collect({**track, "genre": genre}, track.get("_quick_play_year"), track["_quick_play_language"], close=True)
    # A short history has few near artists: songs of the same styles fill the rest.
    missing = limit - sum(len(bucket) for buckets in pools.values() for bucket in buckets)
    if missing > 0 and strangers:
        random.Random(seed).shuffle(strangers)
        wanted = {genre_key(row["genre"]) for row in styles}
        strangers.sort(key=lambda row: track_style(row[0]) not in wanted)
        for row in strangers[:missing]:
            collect(*row, close=True)

    rng = random.Random(seed)
    for buckets in pools.values():
        for bucket in buckets:
            rng.shuffle(bucket)
            bucket[:] = take_turns(bucket)
            # Give enabled radio extras room in the new-song allocation.
            bucket.sort(key=lambda track: track.get("saved") is not False)

    slots, known_slots = allocate(pools, weights, new_share if new_songs else 0, limit, bool(preferred))
    queue = []
    # Picked artists come first. From my taste mixes in other artists of the same styles (owner, 8 Dec 2026: the
    # queue never left the artists it showed first), keeping about OWN_SHARE of each part for the listener's own.
    share = 1.0 if explicit else OWN_SHARE
    for style, (own_known, other_known, own_new, other_new) in pools.items():
        known = known_slots[style]
        new = slots[style] - known
        queue.extend(mix(own_known, other_known, known, share))
        queue.extend(mix(own_new, other_new, new, share))
    for track in queue:
        track.pop("_quick_play_year", None)
        track.pop("_quick_play_language", None)
    counts = dict(new=sum(track["new"] for track in queue))
    counts["known"] = len(queue) - counts["new"]
    return order(queue, preferred, seed), styles, counts, complete


def mix(own, other, count, own_share):
    """count songs with about own_share from own; either side fills in when the other runs short."""
    other_count = min(len(other), count - min(len(own), math.ceil(own_share * count)))
    return own[:count - other_count] + other[:other_count]


def allocate(pools, weights, new_share, limit, prefer_artists):
    capacity = {style: sum(map(len, buckets)) for style, buckets in pools.items()}
    total = min(limit, sum(capacity.values()))
    slots = dict.fromkeys(pools, 0)
    for _ in range(total):
        style = max((key for key in slots if slots[key] < capacity[key]),
                    key=lambda key: total * weights[key] - slots[key])
        slots[style] += 1

    known, upper, own, fresh_own, fresh = {}, {}, {}, {}, {}
    for style, buckets in pools.items():
        own[style], other_known, own_new, other_new = map(len, buckets)
        fresh_own[style], fresh[style] = own_new, own_new + other_new
        known[style] = max(0, slots[style] - fresh[style])
        upper[style] = min(slots[style], own[style] + other_known)
    target = min(sum(upper.values()), max(sum(known.values()), total - math.floor(total * new_share / 100 + .5)))
    own_target = math.ceil(.6 * target) if prefer_artists else 0
    for _ in range(target - sum(known.values())):
        need_own = sum(min(own[key], known[key]) for key in known) < own_target
        style = max((key for key in known if known[key] < upper[key]),
                    key=lambda key: (need_own and known[key] < own[key],
                                     slots[key] - known[key] > fresh_own[key],
                                     slots[key] * target - known[key] * total))
        known[style] += 1

    own_selected = sum(min(own[key], known[key]) for key in known)
    # Replace excess other-artist known tracks from the same style, or leave those slots empty.
    while prefer_artists and 5 * own_selected < 3 * sum(known.values()):
        style = max((key for key in known if known[key] > own[key]),
                    key=lambda key: (slots[key] - known[key] < fresh[key], slots[key] - total * weights[key]))
        if slots[style] - known[style] >= fresh[style]:
            slots[style] -= 1
        known[style] -= 1
    return slots, known
