"""Validate and rewrite Jellyfin media URLs and redact library response fields."""
import re
import urllib.parse


ITEM = r'[0-9a-f-]{32,36}'
MEDIA_PATH = re.compile(
    rf'videos/{ITEM}/(?:stream(?:\.[a-z0-9]{{2,5}})?|[a-z0-9_-]+\.m3u8|'
    rf'(?:[a-z0-9_-]+/)*[a-z0-9_-]+\.(?:mp4|m4s|ts|aac)|{ITEM}/subtitles/[0-9]{{1,4}}/stream\.vtt)', re.I)
USAGE_QUERY = 'fhUsage'
QUERY_SECRET = re.compile(r'^(?:api[_-]?key|token|access[_-]?token|x-emby-token|x-mediabrowser-token)$', re.I)
URI_ATTRIBUTE = re.compile(r'\bURI="([^"\r\n]+)"')
LIBRARY_PRIVATE_FIELDS = {'path', 'imagepath', 'encoderpath', 'directstreamurl', 'password', 'pw'}


def clean_query(query):
    return urllib.parse.urlencode([(key, value) for key, value in urllib.parse.parse_qsl(query, max_num_fields=100)
                                   if not QUERY_SECRET.fullmatch(key)])


def strip_base_path(path, base_path):
    return path[len(base_path):] if base_path and path.startswith(base_path + '/') else path


def playlist_urls(text, resource, ticket, base_path='', usage_id=None):
    def rewrite(value):
        parsed = urllib.parse.urlsplit(value)
        if parsed.scheme or parsed.netloc or parsed.fragment:
            raise ValueError('Unexpected media URL')
        path = urllib.parse.urljoin('/' + resource, strip_base_path(parsed.path, base_path)).lstrip('/')
        if not MEDIA_PATH.fullmatch(path) or path.split('/')[1].lower() != resource.split('/')[1].lower():
            raise ValueError('Unexpected media path')
        query = clean_query(parsed.query)
        if usage_id:
            query = '&'.join(filter(None, (query, f'{USAGE_QUERY}={usage_id}')))
        return f'/api/movies/media/{ticket}/{path}' + (f'?{query}' if query else '')

    def line(value):
        # Jellyfin lists trickplay tiles as an image stream once trickplay is generated. The player loads seek
        # previews through PREVIEW_IMAGE instead, so the line is dropped rather than failing the whole playlist.
        if value.upper().startswith('#EXT-X-IMAGE-STREAM-INF'):
            return None
        if not value or value.startswith('#'):
            return URI_ATTRIBUTE.sub(lambda match: f'URI="{rewrite(match[1])}"', value)
        return rewrite(value)

    return '\n'.join(rewritten for rewritten in map(line, text.splitlines()) if rewritten is not None) + '\n'


def library_json(value, base_path):
    if isinstance(value, list):
        return [library_json(item, base_path) for item in value]
    if isinstance(value, dict):
        safe = {}
        for key, item in value.items():
            if QUERY_SECRET.fullmatch(key) or key.lower() in LIBRARY_PRIVATE_FIELDS:
                continue
            if key == 'TranscodingUrl' and isinstance(item, str):
                url = urllib.parse.urlsplit(item)
                path = strip_base_path(url.path, base_path).lstrip('/')
                if url.scheme or url.netloc or not MEDIA_PATH.fullmatch(path):
                    continue
                item = urllib.parse.urlunsplit(('', '', '/' + path, clean_query(url.query), ''))
            safe[key] = library_json(item, base_path)
        return safe
    return value
