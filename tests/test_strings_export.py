import collections
import re
import subprocess
import sys
import unittest
from pathlib import Path


class StringsExport(unittest.TestCase):
    def test_hungarian_catalog_matches_the_resources(self):
        script = Path(__file__).resolve().parent.parent / 'scripts' / 'export-strings.py'
        result = subprocess.run([sys.executable, str(script), '--check'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_no_text_is_listed_twice(self):
        # The second one would silently replace the first (24 Dec 2026: a song's "by {0}" read "made by").
        for resources in (Path(__file__).resolve().parent.parent / 'clients/FamilyHub.App/Resources').glob('*.resx'):
            names = collections.Counter(re.findall(r'<data name="([^"]+)"', resources.read_text(encoding='utf-8')))
            self.assertEqual([name for name, count in names.items() if count > 1], [], resources.name)


if __name__ == '__main__':
    unittest.main()
