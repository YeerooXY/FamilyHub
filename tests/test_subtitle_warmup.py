import io
import json
import unittest
from unittest.mock import Mock
import urllib.error

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie.subtitle_warmup import SubtitleWarmup


def ident(letter):
    return letter * 32


def film(letter, *streams):
    return dict(Id=ident(letter), MediaSources=[dict(Id=ident(letter), MediaStreams=[
        dict(Type='Subtitle', Index=index, Language=language, IsTextSubtitleStream=text, IsExternal=external)
        for index, language, text, external in streams])])


class Warmup(unittest.TestCase):
    def test_each_film_is_read_once_and_never_while_someone_watches(self):
        items = [film('a', (3, 'deu', True, False), (4, 'eng', True, False), (5, 'hun', True, False)), film('b', (3, 'eng', False, False)),
                 film('c', (0, 'hun', True, True)), film('d', (6, 'hun', True, False)), dict(Id='../x', MediaSources=film('e', (1, 'eng', True, False))['MediaSources'])]
        playing, asked, broken = [True], [], []

        def upstream(request, timeout):
            path = request.full_url.removeprefix('http://jf.test')
            self.assertEqual(request.get_header('Authorization'), 'MediaBrowser Token="fixture"')
            if path.startswith('/Sessions'):
                return io.BytesIO(json.dumps([dict(NowPlayingItem=dict(Id='x'))] if playing[0] else [{}]).encode())
            if path.startswith('/Items?'):
                return io.BytesIO(json.dumps(dict(Items=items)).encode())
            asked.append(path)
            self.assertGreater(timeout, 900)
            if ident('a') in path:
                raise urllib.error.HTTPError(request.full_url, 500, 'broken', {}, io.BytesIO())
            return io.BytesIO(b'WEBVTT')

        warmup = SubtitleWarmup('http://jf.test', 'fixture', Mock(open=upstream))
        warmup.poll()
        self.assertEqual(asked, [])
        playing[0] = False
        wanted = [f'/Videos/{ident("a")}/{ident("a")}/Subtitles/4/Stream.vtt', f'/Videos/{ident("d")}/{ident("d")}/Subtitles/6/Stream.vtt']
        warmup.poll()
        warmup.poll()
        self.assertEqual(asked, wanted)


if __name__ == '__main__':
    unittest.main()
