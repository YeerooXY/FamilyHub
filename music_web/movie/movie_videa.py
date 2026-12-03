"""Videa (Hungarian video site): finding a title and building its download item."""
import html
import re
import urllib.error
import urllib.parse
import urllib.request
from . import movie_search
from .movie_youtube_downloads import MAX_PENDING


VIDEA_LINK = re.compile(r'https://videa\.hu/videok/(?:[^/\s?#"<>]+/)+[^/\s?#"<>]+-([A-Za-z0-9]{16})')


VIDEA_RESULT = re.compile(r'<h2 class="title">\s*<a href="([^"]+)"[^>]*>([^<]+)</a>\s*</h2>')


VIDEA_PAGE_TITLE = re.compile(r'<meta property="og:title" content="([^"]+)"')


VIDEA_EPISODE = re.compile(r'\b(?:s(\d{1,2})[ ._-]*e(\d{1,3})|(\d{1,2})x(\d{1,3})|'
                           r'(\d{1,2})\.?\s*evad\s+(\d{1,3})\.?\s*resz)\b')


VIDEA_EPISODE_CODE = re.compile(r'\bs(\d{2})e(\d{2,3})\b')


VIDEA_HUNGARIAN_SEASON = re.compile(r'(.+?)\s+(\d{1,2})\.?\s+[ée]vad$', re.I)


def videa_player_url(ident):
    return 'https://videa.hu/player?v=' + ident


def videa_title(title):
    def episode_code(match):
        season, episode = (int(part) for part in match.groups() if part is not None)
        return f's{season:02d}e{episode:02d}'

    title = VIDEA_EPISODE.sub(episode_code, movie_search.plain(title))
    return ' '.join(re.findall(r'[a-z0-9]+', title))


def videa_matches(page, wanted, seed=None, season=None):
    cards = VIDEA_RESULT.findall(page)
    if seed and (title := VIDEA_PAGE_TITLE.search(page)):
        cards.insert(0, (seed, title[1]))
    results = {}
    for link, title in cards:
        link, title = html.unescape(link), html.unescape(title).strip()[:250]
        match = VIDEA_LINK.fullmatch(link)
        normalized = videa_title(title)
        if season is not None:
            episode = VIDEA_EPISODE_CODE.search(normalized)
            if not episode or int(episode[1]) != season:
                continue
        if match and len(link) <= 512 and wanted <= movie_search.words(normalized):
            results.setdefault(match[1], dict(url=link, title=title))
            if len(results) == (MAX_PENDING if season is not None else 5):
                break
    return results


def videa_search_url(query):
    return 'https://videa.hu/kereses/' + urllib.parse.quote(query, safe='', errors='replace')


def videa_download_item(data):
    if not isinstance(data, dict):
        return None
    url, title = data.get('url'), data.get('title')
    match = VIDEA_LINK.fullmatch(url) if isinstance(url, str) and len(url) <= 512 else None
    if match and isinstance(title, str) and 0 < len(title.strip()) <= 250:
        ident = match[1]
        return ident, ' '.join(title.split()), None, videa_player_url(ident)


def videa_season(title, season, results):
    episodes = {}
    for row in results.values():
        episode = int(VIDEA_EPISODE_CODE.search(videa_title(row['title']))[2])
        if episode not in episodes or (row['height'] or 0) > (episodes[episode]['height'] or 0):
            episodes[episode] = row
    rows = [episodes[number] for number in sorted(episodes)]
    heights = [row['height'] or 0 for row in rows]
    return dict(title=title, number=season, height=min(heights), max_height=max(heights), episodes=rows)
