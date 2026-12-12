"""Repair song names whose tags were saved in an old Windows code page and read as Latin-1.

Hungarian tags written in Windows-1250 show "tûzbõl" for "tűzből": that code page puts ű and ő where Latin-1 has û and õ.
Russian tags written in Windows-1251 show "Äîìèê" for "Домик". Owner, 12 Dec 2026: these showed in Albums.
"""
import re

_HUNGARIAN = str.maketrans({'õ': 'ő', 'û': 'ű', 'Õ': 'Ő', 'Û': 'Ű'})
_HUNGARIAN_LETTERS = re.compile(r'[áéíóöúüõÁÉÍÓÖÚÜÕ]')
# õ is also Portuguese and Estonian (with ã, ç or ä); û is also French (with è, à, ç, ê, î or ô).
_OTHER_LANGUAGES = re.compile(r'[ãçñàèìòùâêîôäëïÃÇÑÀÈÂÊÎÔÄ]')
_LATIN1_RUN = re.compile(r'[À-ÿ]')


def cyrillic(text):
    """'Äîìèê ñ îêîøêîì' -> 'Домик с окошком' when the whole text decodes to Cyrillic letters, otherwise unchanged."""
    letters = [c for c in text if c.isalpha()]
    if len(letters) < 3 or sum(1 for c in letters if _LATIN1_RUN.match(c)) < 0.8 * len(letters):
        return text
    try:
        fixed = text.encode('cp1252').decode('cp1251')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return text
    fixed_letters = [c for c in fixed if c.isalpha()]
    return fixed if all('Ѐ' <= c <= 'ӿ' or c.isascii() for c in fixed_letters) else text


def repair(fields):
    """Repair a song's title, artist and album together, so a letter in one field decides the language of all three."""
    fields = [cyrillic(value) if isinstance(value, str) else value for value in fields]
    joined = ' '.join(value for value in fields if isinstance(value, str))
    if re.search(r'[õûÕÛ]', joined) and not _OTHER_LANGUAGES.search(joined) and (
            re.search(r'[õÕ]', joined) or _HUNGARIAN_LETTERS.search(joined)):
        fields = [value.translate(_HUNGARIAN) if isinstance(value, str) else value for value in fields]
    return fields


def repair_track(track):
    """The same track dict with title, channel and library_album repaired; other keys untouched."""
    title, channel, album = repair([track.get('title'), track.get('channel'), track.get('library_album')])
    return {**track, 'title': title, 'channel': channel, 'library_album': album}
