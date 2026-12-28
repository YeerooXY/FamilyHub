"""A recipe read from a web page: its name, portions, ingredients, method and picture (24 Dec 2026).

Recipe sites publish these for search engines as JSON-LD. Some leave the list empty there or mark the values in the page
instead, so what the reader itself sees, the rows after "Hozzávalók" or "Ingredients", is read then. A page that holds no
recipe still gives its name and picture, and the person types the rest."""
import html
import json
import re
import urllib.parse
from html.parser import HTMLParser

from . import public_fetch
from .groceries_aisles import fold
from .recipe_lines import NUMBERS, clip, read_lines

PAGE_BYTES = 4 * 1024 * 1024
METHOD = 8000
SKIPPED = {"script", "style", "noscript", "svg", "template", "button", "nav", "footer", "select", "figcaption"}
HEADINGS = {f"h{level}": level for level in range(1, 7)}
BLOCKS = {"p", "div", "ul", "ol", "tr", "table", "br", "section", "article", "header", "figure", "dd", "dt", "blockquote", "main", "aside", "form"} | set(HEADINGS)
MARKED = {"recipeIngredient", "ingredients", "recipeInstructions", "recipeYield"}
INGREDIENTS = re.compile(r"^(hozzavalok|ingredients)\b")
METHODS = re.compile(r"^(elkeszites|elkeszitese|igy keszul|igy keszitsd|method|instructions|directions|preparation|how to make)\b")
PEOPLE = re.compile(r"(?:\bfő(?:re|s)?\b|személy|\badag|\bserv(?:es?|ings?)\b|\bpeople\b|\bpersons?\b|\bportions?\b|\badults?\b|\bchildren\b|\bfeeds?\b)", re.I)
TRACKING = re.compile(r"^(utm_\w+|fbclid|gclid|igshid|mc_\w+)$")


class Page(HTMLParser):
    """What a page says, in one pass: meta tags, JSON-LD, marked values, and its text as rows of (kind, text).

    A row is "h2" and so on, "li", "text", or an empty "check" where a tick box starts an ingredient."""
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.meta, self.data, self.marked, self.rows, self.title = {}, [], {}, [], ""
        self._skip, self._kind, self._text, self._json, self._open, self._in_title = [], "text", [], None, [], False
        self.feed(text)
        self.close()
        self._flush()

    def _flush(self):
        text = " ".join("".join(self._text).split())
        self._text = []
        if text:
            self.rows.append((self._kind, text))

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and "ld+json" in (attrs.get("type") or "").lower():
            self._json = []
        if tag in SKIPPED:
            self._skip.append(tag)
        if self._skip:
            return
        if tag == "meta":
            self.meta.setdefault((attrs.get("property") or attrs.get("name") or attrs.get("itemprop") or "").lower(), attrs.get("content") or "")
        self._in_title = tag == "title"
        for entry in self._open:
            entry["depth"] += tag == entry["tag"]
        if attrs.get("itemprop") in MARKED:
            if tag == "meta":
                self.marked.setdefault(attrs["itemprop"], []).append(attrs.get("content") or "")
            else:
                self._open.append({"name": attrs["itemprop"], "tag": tag, "depth": 1, "text": []})
        if tag == "li":
            self._flush()
            self._kind = "li"
        elif tag in BLOCKS and self._kind != "li" or tag in HEADINGS:
            self._flush()
            self._kind = tag if tag in HEADINGS else "text" if self._kind == "li" else self._kind
        elif tag == "input" and (attrs.get("type") or "").lower() == "checkbox":
            self._flush()
            self.rows.append(("check", ""))
        elif tag in BLOCKS or tag == "td":
            self._text.append(" ")

    def handle_endtag(self, tag):
        if tag == "script" and self._json is not None:
            self.data.append("".join(self._json))
            self._json = None
        if self._skip:
            if tag in self._skip:
                del self._skip[self._skip.index(tag):]
            return
        for entry in list(self._open):
            entry["depth"] -= tag == entry["tag"]
            if entry["depth"] <= 0:
                self._open.remove(entry)
                self.marked.setdefault(entry["name"], []).append(" ".join("".join(entry["text"]).split()))
        if tag in ("li", "ul", "ol") or tag in HEADINGS:
            self._flush()
            self._kind = "text"
        elif tag in BLOCKS and self._kind != "li":
            self._flush()
        elif tag in BLOCKS or tag == "td":
            self._text.append(" ")

    def handle_data(self, data):
        if self._json is not None:
            self._json.append(data)
        if self._skip:
            return
        if self._in_title:
            self.title += data
            return
        self._text.append(data)
        for entry in self._open:
            entry["text"].append(data)


def plain(value):
    """Text of a published value: entities and tags gone, one space between words."""
    return re.sub(r" ([,.;:!?])", r"\1", " ".join(re.sub(r"<[^>]+>", " ", html.unescape(str(value or ""))).split()))


def nodes(value):
    """Every object inside a JSON-LD value."""
    if isinstance(value, list):
        for part in value:
            yield from nodes(part)
    elif isinstance(value, dict):
        yield value
        for part in value.values():
            if isinstance(part, (list, dict)):
                yield from nodes(part)


def published(page):
    """(the recipe object, every object by its id) from the page's JSON-LD; the recipe is empty when there is none."""
    found = []
    for text in page.data:
        try:
            found += nodes(json.loads(re.sub(r"^\s*(?://)?\s*<!(?:--|\[CDATA\[)|(?://)?\s*(?:-->|\]\]>)\s*$", "", text).strip(), strict=False))
        except (ValueError, RecursionError):
            continue
    recipes = [node for node in found if "Recipe" in (node["@type"] if isinstance(node.get("@type"), list) else [node.get("@type")])]
    best = max(recipes, key=lambda node: len(node.get("recipeIngredient") or node.get("ingredients") or ""), default={})
    return best, {node["@id"]: node for node in found if isinstance(node.get("@id"), str) and len(node) > 1}


def name_of(recipe, page, host):
    text = plain(recipe.get("name")) or plain(page.meta.get("og:title")) or next((text for kind, text in page.rows if kind == "h1"), "") or plain(page.title)
    site = {fold(page.meta.get("og:site_name", "")), fold(host.removeprefix("www.")), fold(host.removeprefix("www.").rsplit(".", 1)[0])} - {""}
    for mark in (" | ", " - ", " – ", " • "):
        head, found, tail = text.rpartition(mark)
        if found and head and (mark == " | " or fold(tail) in site or fold(tail).replace(" ", "") in site):
            text = head
    return clip(re.sub(r"\s+(?:recept(?:je)?|recipe)$", "", text.strip(" |-–•"), flags=re.I), 100)


def portions_of(value):
    """How many people a yield feeds, or None: "4", "4 főre", "Serves 4 to 6", but not "24 cookies" or "a 26 cm tin"."""
    for part in value if isinstance(value, list) else [value]:
        if isinstance(part, dict):
            part = part.get("value")
        text = plain(part)
        if text.isdigit():
            number = int(text)
        elif PEOPLE.search(text):
            numbers = [int(word) if word.isdigit() else NUMBERS.get(word, 0) for word in re.findall(r"\d+|[^\W\d]+", text.lower())]
            numbers = [int(number) for number in numbers if number >= 1 and number == int(number)]
            number = sum(numbers) if "+" in text and "adult" in text.lower() else numbers[0] if numbers else 0
        else:
            continue
        if 1 <= number <= 50:
            return number
    return None


def steps_of(value):
    """The method, one step a line, from text, a list of texts, steps, or sections of steps."""
    steps = []
    for part in value if isinstance(value, list) else [value]:
        if isinstance(part, dict) and part.get("itemListElement"):
            inner = steps_of(part["itemListElement"])
            if inner and plain(part.get("name")):
                inner[0] = f"{plain(part['name']).rstrip(':')}: {inner[0]}"
            steps += inner
        elif isinstance(part, dict):
            steps += steps_of(part.get("text") or part.get("name") or "")
        else:
            # Some sites join their paragraphs without a space: "főzzük puhára.Ezután szűrjük le".
            text = re.sub(r"(?i)<br\s*/?>|</p>|</li>", "\n", html.unescape(str(part or "")))
            text = re.sub(r"(?<=[a-záéíóöőúüű)][.!?])(?=[A-ZÁÉÍÓÖŐÚÜŰ][a-záéíóöőúüű])", "\n", text)
            steps += [line for line in map(plain, text.split("\n")) if line]
    return steps


def sections(rows, starts, stops):
    """The rows under each heading that matches starts, up to the next heading of its level or one that matches stops."""
    for index, (kind, text) in enumerate(rows):
        if not starts.search(fold(text)) or kind not in HEADINGS and len(text) > 40:
            continue
        level, found = HEADINGS.get(kind, 7), []
        for row in rows[index + 1:]:
            if HEADINGS.get(row[0], 8) <= level or len(row[1]) <= 40 and stops.search(fold(row[1])):
                break
            found.append(row)
        yield text, found


def listed(rows):
    """The ingredient lines on the page itself, and how many people they are for."""
    best, portions = [], None
    for title, found in sections(rows, INGREDIENTS, METHODS):
        lines = []
        if any(kind == "check" for kind, _ in found):
            for index, (kind, _) in enumerate(found):
                if kind == "check":
                    parts = []
                    for kind, text in found[index + 1:index + 4]:
                        if kind not in ("text", "li") or len(text) > 80:
                            break
                        parts.append(text)
                        if kind == "li":
                            break
                    lines.append(" ".join(parts))
        elif any(kind == "li" for kind, _ in found):
            lines = [text for kind, text in found if kind == "li"]
        else:
            lines = [text for kind, text in found if kind == "text" and len(text) <= 120]
        if sum(any(mark.isdigit() for mark in line) for line in lines) >= 2 and len(lines) > len(best):
            best, portions = lines, portions_of([title] + [text for _, text in found[:3]])
    return best, portions


def told(rows):
    """The method on the page itself: its numbered rows when there are any, else its paragraphs."""
    best, weight = [], 0
    for _, found in sections(rows, METHODS, INGREDIENTS):
        items = [text for kind, text in found if kind == "li" and len(text) > 15]
        steps = items if len(items) > 1 else [text for kind, text in found if kind in ("text", "li") and len(text) > 30]
        size = sum(map(len, steps)) * (3 if steps is items else 1)
        if size > max(weight, 40):
            best, weight = steps, size
    return best


def picture_of(recipe, page, known, url):
    """The address of the dish's picture, nearest to the 4:3 of the recipe cards when the site offers several."""
    offered = []
    images = recipe.get("image")
    for image in images if isinstance(images, list) else [images]:
        if isinstance(image, dict):
            image = image if image.get("url") or image.get("contentUrl") else known.get(image.get("@id"), {})
            address, sides = image.get("url") or image.get("contentUrl"), [str(image.get(side) or "").removesuffix("px") for side in ("width", "height")]
            size = tuple(int(side) if side.isdigit() else 0 for side in sides)
        else:
            address, size = image, (0, 0)
        if isinstance(address, str) and address:
            offered.append((address, size))
    sized = [(address, size) for address, size in offered if size[0] >= 600 and size[1] >= 400]
    if sized:
        address = min(sized, key=lambda entry: abs(entry[1][0] / entry[1][1] - 4 / 3))[0]
    elif len(offered) == 3 and not any(size[0] for _, size in offered):
        address = offered[1][0]  # the three shapes search engines ask for, with 4:3 between the square and the wide one
    else:
        address = page.meta.get("og:image") or (offered[0][0] if offered else "")
    address = urllib.parse.urljoin(url, html.unescape(address.strip())) if address else ""
    return address if address.startswith(("http://", "https://")) else ""


def read_page(text, url):
    """{title, portions, ingredients, notes, picture} of a page; what it does not say is empty."""
    page = Page(text)
    recipe, known = published(page)
    host = urllib.parse.urlsplit(url).hostname or ""
    portions = portions_of(recipe.get("recipeYield") or page.marked.get("recipeYield") or "")
    lines = recipe.get("recipeIngredient") or recipe.get("ingredients") or page.marked.get("recipeIngredient") or page.marked.get("ingredients") or []
    lines = [plain(line) for part in (lines if isinstance(lines, list) else [lines]) if isinstance(part, str) for line in re.split(r"\n|<br\s*/?>", part)]
    ingredients = read_lines(lines)
    if len(ingredients) < 2:
        lines, seen = listed(page.rows)
        ingredients, portions = read_lines(lines) or ingredients, portions or seen
    steps = steps_of(recipe.get("recipeInstructions") or "")
    if sum(map(len, steps)) < 60:
        steps = told(page.rows) or steps or page.marked.get("recipeInstructions", [])
    return {"title": name_of(recipe, page, host), "portions": portions or 4, "ingredients": ingredients,
            "notes": clip("\n".join(steps), METHOD), "picture": picture_of(recipe, page, known, url)}


def words_of(text):
    """Everything a page says, for a recipe told without a list: its description, the text under a video, and its rows."""
    page = Page(text)
    under = re.search(r'"shortDescription":("(?:[^"\\]|\\.)*")', text)
    try:
        under = json.loads(under[1]) if under else ""
    except ValueError:
        under = ""
    said = [page.meta.get("og:title") or page.title, under or page.meta.get("og:description") or page.meta.get("description") or "", *(text for _, text in page.rows)]
    return "\n".join(part.strip() for part in said if part.strip())


def link_of(text):
    """The web address in what someone pasted, without tracking marks, or None. Phones share "Look at this: https://…"."""
    match = re.search(r"https?://[^\s<>\"]+", text or "", re.I) or re.fullmatch(r"\s*((?:[\w-]+\.)+[a-z]{2,}(?:/[^\s<>\"]*)?)\s*", text or "", re.I)
    if not match:
        return None
    link = match[0].strip().rstrip(".,;)")
    try:
        parts = urllib.parse.urlsplit(link if "://" in link else "https://" + link)
    except ValueError:
        return None
    query = urllib.parse.urlencode([(key, value) for key, value in urllib.parse.parse_qsl(parts.query, keep_blank_values=True) if not TRACKING.match(key)])
    link = urllib.parse.urlunsplit((parts.scheme.lower(), parts.netloc, parts.path, query, ""))
    return link if len(link) <= 500 and parts.hostname else None


def decode(data, content_type):
    """Older Hungarian sites still send iso-8859-2, named in the header or in the page."""
    named = re.search(r"charset=[\"']?([\w-]+)", content_type, re.I) or re.search(rb"charset=[\"']?([\w-]+)", data[:4096], re.I)
    charset = named[1] if named else "utf-8"
    try:
        return data.decode(charset if isinstance(charset, str) else charset.decode("ascii"), "replace")
    except LookupError:
        return data.decode("utf-8", "replace")


def read_link(link, fetch=public_fetch.fetch):
    """read_page of a link, with its address as source, and the page's words. Raises one of public_fetch.ERRORS when the page cannot be had."""
    url, content_type, data = fetch(link, PAGE_BYTES)
    if "html" not in content_type.lower() and b"<html" not in data[:2048].lower():
        raise public_fetch.Refused("This link does not lead to a web page.")
    page = decode(data, content_type)
    return {**read_page(page, url), "source": link}, words_of(page)
