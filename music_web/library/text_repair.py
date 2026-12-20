"""Repair song names whose tags were saved in an old code page and read as Latin-1.

Hungarian tags written in Windows-1250 show "tûzbõl" for "tűzből": that code page puts ű and ő where Latin-1 has û and õ.
Russian tags written in Windows-1251 show "Äîìèê" for "Домик". Owner, 12 Dec 2026: these showed in Albums.
Songs of that age also carry KOI8-R and DOS names, UTF-8 read as Latin-1 and UTF-16 with its bytes swapped (20 Dec 2026).
"""
import re

_HUNGARIAN = str.maketrans({'õ': 'ő', 'û': 'ű', 'Õ': 'Ő', 'Û': 'Ű'})
_HUNGARIAN_LETTERS = re.compile(r'[áéíóöúüõÁÉÍÓÖÚÜÕ]')
# õ is also Portuguese and Estonian (with ã, ç or ä); û is also French (with è, à, ç, ê, î or ô).
_OTHER_LANGUAGES = re.compile(r'[ãçñàèìòùâêîôäëïÃÇÑÀÈÂÊÎÔÄ]')
_HIGH_WORD = re.compile(r'[\x80-\xff]{4,}')
# How often each letter appears in Russian text, in percent: the right code page reads as ordinary words.
_RUSSIAN = dict(zip('оеаинтсрвлкмдпуяыьгзбчйхжшюцщэф', (
    11, 8.5, 8, 7.4, 6.7, 6.3, 5.5, 4.7, 4.5, 4.4, 3.5, 3.2, 3, 2.8, 2.6, 2, 1.9, 1.7, 1.7, 1.7, 1.6, 1.4, 1.2, 1, .9, .7, .6, .5,
    .4, .3, .3)))
# DOS (cp852) vowels inside a word, where Windows-1252 has quotation marks and currency signs.
_DOS_VOWEL = re.compile(r'[a-z][\x81\x82\x8b\x94\xa1-\xa3][a-z]')
_HUNGARIAN_ALPHABET = set('áéíóöőúüűÁÉÍÓÖŐÚÜŰ')
_POLISH_ALPHABET = set('ąćęłńóśźżĄĆĘŁŃÓŚŹŻ')
_CZECH_ALPHABET = set('áčďéěíľĺňóôŕřšťúůýžäÁČĎÉĚÍĽĹŇÓÔŔŘŠŤÚŮÝŽÄ')


def _latin1(text):
    """The text with one character for each original byte, or None when it was never read from a one-byte code page."""
    try:
        return ''.join(c if ord(c) < 256 else c.encode('cp1252').decode('latin-1') for c in text)
    except UnicodeEncodeError:
        return None


def _decoded(text, codec):
    try:
        return text.encode('latin-1').decode(codec)
    except UnicodeDecodeError:
        return None


def _unicode(text):
    """UTF-16 with swapped bytes ('䔀搀' for 'Ed') and UTF-8 read as a one-byte code page ('Ã©' for 'é')."""
    body = text.strip('\ufffd\ufffe\ufeff')
    if len(body) >= 3 and sum(1 for c in body if ord(c) > 255 and not ord(c) & 255) >= .8 * len(body):
        swapped = body.encode('utf-16-be', 'surrogatepass').decode('utf-16-le', 'replace')
        if '\ufffd' not in swapped:
            return swapped.strip('\ufeff\x00 ')
    raw = _latin1(text)
    if raw and not raw.isascii():
        return _decoded(raw, 'utf-8') or text
    return text


def _russian_score(text, codec):
    """How Russian the text reads in this code page; 0 when it is not Cyrillic at all."""
    decoded = _decoded(text, codec)
    letters = [c for c in decoded or '' if ord(c) > 127 and c not in '«»–—…№’“”„\xa0']
    if not letters or not all('а' <= c.lower() <= 'я' or c in 'ёЁіІїЇєЄґҐўЎ' for c in letters):
        return 0
    # 'пРИВЕТ': a capital after a small letter means the other Russian code page.
    inverted = sum(len(word) for word in re.findall(r'\b[а-я][А-Я]+', decoded))
    return max(.01, sum(_RUSSIAN.get(c.lower(), 0) for c in letters) / len(letters) - 5 * inverted / len(letters))


def cyrillic(fields):
    """'Äîìèê ñ îêîøêîì' -> 'Домик с окошком' in every field that is Cyrillic as a whole or has a whole Cyrillic word."""
    def russian(text):
        raw = _latin1(text)
        if not raw:
            return None
        if any(len(set(word)) > 1 for word in _HIGH_WORD.findall(raw)):
            return raw
        letters = [c for c in raw if c.isalpha()]
        high = [c for c in letters if c >= '\xc0']
        return raw if len(letters) >= 3 and len(set(high)) > 1 and len(high) >= .8 * len(letters) else None

    def short(text):
        """A short name such as 'ВИА', which is Cyrillic only when another field of the song is."""
        raw = _latin1(text) or ''
        high = len(re.findall(r'[\x80-\xff]', raw))
        return raw if high > 1 and high >= .8 * (high + len(re.findall('[A-Za-z]', raw))) else None

    found = [russian(text) for text in fields]
    if any(found):
        found = [raw or short(text) for raw, text in zip(found, fields)]
    sample = ' '.join(filter(None, found))
    scores = {codec: _russian_score(sample, codec) for codec in ('cp1251', 'koi8-r', 'cp866')} if sample else {}
    best = max(scores, key=scores.get, default=None)
    if not best or scores[best] <= 0:
        # Fields in different languages: each one that reads as Windows-1251 is repaired by itself.
        return [_decoded(raw, 'cp1251') if raw and _russian_score(raw, 'cp1251') > 0 else text
                for text, raw in zip(fields, found)]
    if best != 'cp1251' and scores[best] < scores['cp1251'] * 1.25:
        best = 'cp1251'
    return [_decoded(raw, best) if raw else text for text, raw in zip(fields, found)]


def _european(fields):
    """Hungarian, Polish and Czech letters, and the quotation marks and dashes of Windows-1252."""
    joined = ' '.join(fields)
    raw = [_latin1(text) for text in fields]
    for found, codec, alphabet in (
            (_DOS_VOWEL.search(' '.join(filter(None, raw))), 'cp852', _HUNGARIAN_ALPHABET),
            (re.search(r'[a-zêñó][³¹¿][a-zêñó]', joined), 'cp1250', _POLISH_ALPHABET),
            ('ø' in joined and re.search(r'[ìèùžš]', joined), 'cp1250', _CZECH_ALPHABET)):
        decoded = [_decoded(value, codec) if value else text for value, text in zip(raw, fields)] if found else []
        if decoded and all(value and all(c.isascii() or not c.isalpha() or c in alphabet for c in value) for value in decoded):
            return decoded
    # Control characters that never belong in a name: Windows-1252 has its quotation marks and dashes there.
    fields = [re.sub('[\x80-\x9f]', lambda c: c[0].encode('latin-1').decode('cp1252', 'ignore') if c[0] not in '\x88\x98' else '', text)
              for text in fields]
    if re.search(r'[õûÕÛ]', joined) and not _OTHER_LANGUAGES.search(joined) and (
            re.search(r'[õÕ]', joined) or _HUNGARIAN_LETTERS.search(joined)):
        return [text.translate(_HUNGARIAN) for text in fields]
    return fields


def repair(fields):
    """Repair a song's title, artist and album together, so a letter in one field decides the language of all three."""
    texts = [value if isinstance(value, str) else '' for value in fields]
    if ''.join(texts).isascii():
        return list(fields)
    fixed = _european(cyrillic([_unicode(text) for text in texts]))
    return [new if isinstance(value, str) else value for value, new in zip(fields, fixed)]


def tag_names(tags):
    """ffprobe tags (bytes that are not UTF-8 kept as surrogates) with names in an old code page turned into the right letters."""
    def text(value):
        if not isinstance(value, str) or not any('\udc80' <= c <= '\udcff' for c in value):
            return value
        return value.encode('utf-8', 'surrogateescape').decode('latin-1')

    tags = {key: text(value) for key, value in tags.items()}
    present = [key for key in ('title', 'artist', 'album', 'album_artist', 'albumartist') if key in tags]
    return {**tags, **dict(zip(present, repair([tags[key] for key in present])))}


def repair_track(track):
    """The same track dict with title, channel and library_album repaired; other keys untouched."""
    title, channel, album = repair([track.get('title'), track.get('channel'), track.get('library_album')])
    return {**track, 'title': title, 'channel': channel, 'library_album': album}
