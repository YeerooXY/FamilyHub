"""Hungarian words for an English Wordle answer, from Wiktionary's human-written translations."""
import json
import re
from urllib.parse import quote

LIMIT = 4
PAGE_LIMIT = 2 << 20
QUERY = ("https://{site}.wiktionary.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main"
         "&format=json&formatversion=2&titles={titles}")
# {{t|hu|ruha}}, {{t+|hu|ruha}}, {{tt+|hu|ruha}} in an English translation table.
TRANSLATION = re.compile(r"\{\{tt?\+?\|hu\|([^|}]+)")
LINK = re.compile(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]")
TEMPLATE = re.compile(r"\{\{[^{}]*\}\}")
QUOTED = re.compile(r"'{2,}")


def clean(text):
    text = QUOTED.sub("", TEMPLATE.sub("", LINK.sub(r"\1", text)))
    text = re.sub(r"\([^)]*\)", "", text)
    return " ".join(text.replace("[", "").replace("]", "").split()).strip(" ,;.:")


def english_section(wikitext):
    start = wikitext.find("\n==English==")
    if start < 0 and not wikitext.startswith("==English=="):
        return ""
    body = wikitext[start + 1:] if start >= 0 else wikitext
    following = re.search(r"\n==[^=]", body[2:])
    return body[:following.start() + 2] if following else body


def from_english(wikitext):
    return [clean(word) for word in TRANSLATION.findall(english_section(wikitext))]


def from_hungarian(wikitext):
    """The hu.wiktionary entry: numbered glosses under an English heading such as {{engfn}}."""
    words, inside = [], False
    for line in wikitext.splitlines():
        if re.match(r"\{\{eng[a-z]*\}\}\s*$", line.strip()):
            inside = True
            continue
        if not inside:
            continue
        if line.startswith("#") and not line.startswith(("#:", "#*")):
            words.extend(clean(part) for part in re.split(r"[;,]", line.lstrip("# ")))
        elif words or line.startswith(("{{", "----", "=")):
            break
    return words


def pages(fetch, site, titles):
    raw = fetch(QUERY.format(site=site, titles=quote("|".join(titles))), PAGE_LIMIT)
    if len(raw) > PAGE_LIMIT:
        raise ValueError("Wiktionary response exceeded its limit")
    found = json.loads(raw).get("query", {}).get("pages", [])
    return {page.get("title"): ((page.get("revisions") or [{}])[0].get("slots", {}).get("main", {})
                                .get("content", "")) for page in found if isinstance(page, dict)}


def hungarian_words(fetch, word):
    """Up to four Hungarian words, most common sense first; [] when Wiktionary has none."""
    english = pages(fetch, "en", [word, word + "/translations"])
    # Common words keep their main tables on a /translations subpage (no language heading there),
    # so it comes first: "light" gives fény rather than the verb gyújt.
    words = [clean(item) for item in TRANSLATION.findall(english.get(word + "/translations", ""))]
    words += from_english(english.get(word, ""))
    if not words:
        words = from_hungarian(pages(fetch, "hu", [word]).get(word, ""))
    unique = []
    for candidate in words:
        if candidate and len(candidate) <= 40 and candidate.casefold() not in {item.casefold() for item in unique}:
            unique.append(candidate)
    return unique[:LIMIT]
