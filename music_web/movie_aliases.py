"""Pure title normalization and alias generation for the movie index."""
import re
import unicodedata


WORDS = re.compile(r'[^\W_]+')
ROMAN = ('I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX').split()
NUMBER = r'(?:[1-9][0-9]?|' + '|'.join(reversed(ROMAN)) + r')'
NUMBERED = re.compile(rf'\b(?:(Episode|Part|Chapter)\s+({NUMBER})|({NUMBER}))(?!\w)', re.I)
SEPARATOR = re.compile(r'\s*[:–—]\s*|\s+-\s+')
ARTICLE = re.compile(r'^the\s+', re.I)
COLLECTION = re.compile(r'\s*(?:[:–—-]\s*)?\b(?:collection|saga|trilogy|quadrilogy|anthology)$', re.I)


def fold(value):
    normalized = unicodedata.normalize('NFKD', value.casefold())
    return ' '.join(WORDS.findall(''.join(c for c in normalized if not unicodedata.combining(c))))


def initialism(name):
    words = WORDS.findall(ARTICLE.sub('', name))
    return ''.join(word[0].upper() for word in words) if len(words) >= 3 else ''


def aliases(titles, collection=None, position=None):
    """Return (name, kind, weight) triples, strongest spellings first."""
    titles = [' '.join(name.split()) for name in titles if isinstance(name, str) and name.strip()]
    known = {name.casefold() for name in titles}
    generated = {}

    def add(name, weight):
        name = ' '.join(name.split()).strip(' :–—-')
        key = name.casefold()
        if WORDS.search(name) and key not in known and len(name) <= 250 and weight > generated.get(key, ('', '', 0))[2]:
            generated[key] = (name, 'alias', weight)

    def spellings(name, weight):
        article = ARTICLE.sub('', name) if ARTICLE.match(name) else 'The ' + name
        for variant, score in ((name, weight), (article, weight - 8)):
            add(variant, score)
            add(re.sub(r'\band\b', '&', variant, flags=re.I), score - 7)
            add(variant.replace('&', ' and '), score - 7)

    def numbered(base, number, marker='', tail='', preferred=''):
        forms = [str(number)]
        if number <= len(ROMAN):
            forms.append(ROMAN[number - 1])
        if preferred in forms:
            forms.remove(preferred)
            forms.insert(0, preferred)
        for form in forms:
            spellings(f'{base} {form}{tail}', 61 if tail else 65)
            for label in dict.fromkeys((marker or 'Episode', 'Episode', 'Part', 'Chapter')):
                spellings(f'{base} {label.title()} {form}{tail}', (64 if tail else 68) if label == marker else 45)

    for title in titles:
        spellings(title, 60)
        segments = SEPARATOR.split(title)
        flat = ' '.join(segments)
        spellings(flat, 63)
        if len(segments) > 1:
            spellings(': '.join(segments), 58)
            spellings(' - '.join(segments), 58)
        for match in NUMBERED.finditer(flat):
            marker, marked, unmarked = match.groups()
            token = marked or unmarked
            base, tail = flat[:match.start()].strip(), flat[match.end():]
            # Use uppercase Roman numerals when the title has no episode marker.
            if not base or (not marker and not token.isdecimal() and token != token.upper()):
                continue
            roman = token.upper()
            if not token.isdecimal() and roman not in ROMAN:
                continue
            number = int(token) if token.isdecimal() else ROMAN.index(roman) + 1
            marker = marker.title() if marker else ''
            numbered(base, number, marker, tail, roman)
            if tail.strip() and (marker or len(segments) > 1):
                spellings(f'{flat[:match.end()]}: {tail.strip()}', 58)
                spellings(f'{flat[:match.end()]} - {tail.strip()}', 58)
            if marker or len(segments) > 1:
                numbered(base, number, marker, preferred=roman)
            if marker and tail.strip():
                spellings(tail, 72)
                spellings(f'{base} {tail.strip()}', 74)
        if len(segments) > 1:
            subtitle = segments[-1]
            if len(WORDS.findall(subtitle)) >= 2 and not NUMBERED.match(subtitle):
                spellings(subtitle, 72)
        if acronym := initialism(segments[0]):
            add(acronym, 48)

    if collection and position and position > 0:
        base = COLLECTION.sub('', collection).strip()
        if base:
            numbered(base, position)
            if acronym := initialism(base):
                numbered(acronym, position)
    return sorted(generated.values(), key=lambda alias: -alias[2])
