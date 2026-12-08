"""Styles use the tokens in clients/FamilyHub.App/wwwroot/tokens.css (8 Dec 2026, docs/plans/ui-foundation).

Each app stylesheet and Razor file may not gain raw colours, raw text sizes, raw corner radii or raw spacing. Files that already have
them keep a ceiling in tests/style_baseline.json that only goes down: after moving a file onto the tokens, run
    python tests/test_style_tokens.py --lower
to record the lower counts. New files start at zero. Spotify's brand green is never allowed (owner, 8 Dec 2026).
"""
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE = Path(__file__).with_name('style_baseline.json')
APP = 'clients/FamilyHub.App/'
EXEMPT = {APP + 'wwwroot/tokens.css'}
# Signature looks keep their own palettes (owner, 8 Dec 2026): Wordle's tile and key greys (daily-wordle-1.css) and the
# leaderboard podium metals. Their baselines hold those colours; never snap them to the shared greys.
SKIPPED = ('/bin/', '/obj/', '/_framework/', '/lib/')

COLOUR = re.compile(r'#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(', re.I)
SIZE = re.compile(r'font-size\s*:\s*([^;}"]+)', re.I)
SPACE = re.compile(r'(?<![\w-])(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?\s*:\s*([^;}"]+)', re.I)
RADIUS = re.compile(r'border-(?:top-|bottom-)?(?:left-|right-)?radius\s*:\s*([^;}"]+)', re.I)
RAW_NUMBER = re.compile(r'(?<![\w-])\d*\.?\d+(?:px|rem|em|pt|vw|vh|%)?(?![\w-])')
BANNED = re.compile(r'#1ed760\b', re.I)


def style_files():
    names = subprocess.run(['git', 'ls-files', '--others', '--cached', '--exclude-standard', APP],
                           cwd=ROOT, capture_output=True, text=True, check=True).stdout.split('\n')
    for name in sorted(set(names)):
        if (name.endswith(('.css', '.razor')) and name not in EXEMPT and not any(part in name for part in SKIPPED)
                and (ROOT / name).is_file()):
            yield name


def strip_comments(text):
    return re.sub(r'/\*.*?\*/|@\*.*?\*@', '', text, flags=re.S)


def raw_values(value):
    """Numbers outside var(...) fallbacks; 0 and 50% (circles) are allowed."""
    outside = re.sub(r'var\([^()]*(?:\([^()]*\)[^()]*)*\)', '', value)
    return [number for number in RAW_NUMBER.findall(outside) if number not in ('0', '50%', '100%')]


def spacing_values(value):
    if '(' in value:
        return []
    return [n for n in raw_values(value) if (m := re.fullmatch(r'(\d*\.?\d+)(px|rem)', n))
            and 3.5 <= float(m.group(1)) * (16 if m.group(2) == 'rem' else 1) <= 34]


def counts(text):
    text = strip_comments(text)
    if text.lstrip().startswith('@') or '<' in text:
        # Razor: only style attributes and <style> blocks hold CSS.
        text = ' '.join(re.findall(r'style\s*=\s*"([^"]*)"', text) + re.findall(r'<style[^>]*>(.*?)</style>', text, re.S))
    return {
        'colours': len(COLOUR.findall(text)),
        'sizes': sum(1 for value in SIZE.findall(text) if raw_values(value)),
        'radii': sum(1 for value in RADIUS.findall(text) if raw_values(value)),
        # Spacing (8 Dec 2026): 1-3 px hairlines and large layout offsets for icons stay allowed.
        'spacing': sum(1 for value in SPACE.findall(text) if spacing_values(value)),
    }


def measure():
    result = {}
    for name in style_files():
        found = counts((ROOT / name).read_text(encoding='utf-8', errors='replace'))
        if any(found.values()):
            result[name] = found
    return result


class StyleTokens(unittest.TestCase):
    def test_no_file_gains_raw_style_values(self):
        baseline = json.loads(BASELINE.read_text(encoding='utf-8'))
        problems = []
        for name, found in measure().items():
            ceiling = baseline.get(name, {})
            for kind, count in found.items():
                if count > ceiling.get(kind, 0):
                    problems.append(f'{name}: {count} raw {kind}, the limit is {ceiling.get(kind, 0)}. Use the tokens in tokens.css.')
        self.assertEqual(problems, [])

    def test_spotify_green_is_never_used(self):
        used = [name for name in style_files() if BANNED.search((ROOT / name).read_text(encoding='utf-8', errors='replace'))]
        self.assertEqual(used, [], 'Use var(--fh-accent) instead of #1ed760.')

    def test_fonts_come_from_the_three_tokens(self):
        # Owner, 8 Dec 2026: only a few fonts. Interface, game titles and file previews each have one token.
        named = re.compile(r'(?<![-\w])font(?:-family)?\s*:[^;}]*(?:"[^"]+"|\'[^\']+\'|\b(?:Arial|Helvetica|Georgia|Consolas|Roboto|'
                           r'system-ui|sans-serif|serif|monospace)\b)', re.I)
        used = [name for name in style_files() if named.search(strip_comments((ROOT / name).read_text(encoding='utf-8', errors='replace')))]
        self.assertEqual(used, [], 'Use var(--fh-font), var(--fh-font-title) or var(--fh-font-mono).')

    def test_baseline_names_real_files(self):
        baseline = json.loads(BASELINE.read_text(encoding='utf-8'))
        self.assertEqual(sorted(name for name in baseline if not (ROOT / name).is_file()), [])


def lower():
    """Records current counts where they went down; never raises a ceiling."""
    old = json.loads(BASELINE.read_text(encoding='utf-8')) if BASELINE.exists() else None
    now = measure()
    if old is None:
        new = now
    else:
        new = {}
        for name, ceiling in old.items():
            found = now.get(name, {})
            kept = {kind: min(limit, found.get(kind, 0)) for kind, limit in ceiling.items()}
            if any(kept.values()) and (ROOT / name).is_file():
                new[name] = kept
    BASELINE.write_text(json.dumps(new, indent=1, sort_keys=True) + '\n', encoding='utf-8')
    total = {kind: sum(entry.get(kind, 0) for entry in new.values()) for kind in ('colours', 'sizes', 'radii', 'spacing')}
    print(f'{len(new)} files with raw values; totals {total}')


if __name__ == '__main__':
    if sys.argv[1:] == ['--lower']:
        lower()
    else:
        unittest.main()
