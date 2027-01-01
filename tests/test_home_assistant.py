"""The files of the Home Assistant integration fit together. tests/home_assistant_check.py runs it in a real Home Assistant."""
import json
import re
import unittest
from pathlib import Path

from music_web.access_keys import ROUTES
from test_music_web import Base

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / 'custom_components' / 'familyhub_server'
CODE = {path.name: path.read_text(encoding='utf-8') for path in FOLDER.glob('*.py')}


def read(path): return json.loads(path.read_text(encoding='utf-8'))


def texts(tree, name=''):
    """{'config.step.user.title': 'Connect FamilyHub', …}"""
    if isinstance(tree, str): return {name[1:]: tree}
    return {key: text for part, value in tree.items() for key, text in texts(value, f'{name}.{part}').items()}


class HomeAssistantFiles(unittest.TestCase):
    def test_home_assistant_and_hacs_accept_the_files(self):
        manifest = read(FOLDER / 'manifest.json')
        self.assertEqual([path.name for path in (ROOT / 'custom_components').iterdir() if path.is_dir()], [FOLDER.name], 'HACS takes one integration per repository')
        self.assertEqual(manifest['domain'], FOLDER.name)
        self.assertIn(f'DOMAIN = "{FOLDER.name}"', CODE['const.py'])
        self.assertEqual(list(manifest)[:2] + sorted(list(manifest)[2:]), list(manifest), 'Home Assistant wants domain, name, then the alphabet')
        self.assertRegex(manifest['version'], r'^\d+\.\d+\.\d+$')
        self.assertTrue((ROOT / manifest['documentation'].split('/blob/main/')[1]).is_file(), manifest['documentation'])
        self.assertRegex(read(ROOT / 'hacs.json')['homeassistant'], r'^20\d\d\.\d+\.\d+$')
        for name, size in (('icon.png', 256), ('icon@2x.png', 512)):
            self.assertEqual([int.from_bytes((FOLDER / 'brand' / name).read_bytes()[at:at + 4]) for at in (16, 20)], [size, size], name)
        for name, source in CODE.items(): compile(source, name, 'exec')

    def test_both_languages_have_every_text(self):
        english, hungarian = (texts(read(FOLDER / 'translations' / f'{language}.json')) for language in ('en', 'hu'))
        self.assertEqual(english.keys(), hungarian.keys())
        for key, text in english.items():
            self.assertEqual(set(re.findall(r'{\w+}', text)), set(re.findall(r'{\w+}', hungarian[key])), key)
        used = {f'exceptions.{key}.message' for source in CODE.values() for key in re.findall(r'translation_key="(\w+)"', source)}
        used |= {f'config.step.{step}.title' for step in re.findall(r'_form\("(\w+)"', CODE['config_flow.py'])}
        errors = re.findall(r'self\._errors\[[^\]]+\] = "(\w+)"(?: if .+ else "(\w+)")?', CODE['config_flow.py'])
        used |= {f'config.error.{key}' for pair in errors for key in pair if key}
        self.assertEqual({key for key in english if key.startswith(('exceptions.', 'config.error.')) or key.endswith('.title')}, used)


class HomeAssistantRequests(Base):
    def test_it_asks_only_what_a_key_opens(self):
        asked = re.findall(r'"(GET|POST)", "(/api/[^"]+)"', CODE['api.py']) + [('GET', '/api/artwork/' + 'A' * 11)]
        self.assertEqual(len(asked), 6)
        server = self.app.url_map.bind('')
        for method, path in asked: self.assertIn(server.match(path, method)[0], ROUTES, path)


if __name__ == '__main__': unittest.main()
