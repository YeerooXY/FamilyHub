"""Checks a file-splitting plan written by a worker.

A plan has one `## path/to/file` section per file. Each section lists the proposed modules as bullet lines such as
`- name.ext (~320 lines): what moves there` and names the tests that prove the split changed nothing.
The check fails when a proposed module is over 500 lines or a section has no modules or no tests.
"""
import re
import sys
from pathlib import Path

LIMIT = 500
MODULE = re.compile(r'^- `?([^`\s]+)`? \(~(\d+) lines\)', re.M)


def check(path):
    text = Path(path).read_text(encoding='utf-8')
    problems = []
    sections = re.split(r'^## ', text, flags=re.M)[1:]
    if not sections:
        problems.append('The plan has no "## file" sections.')
    for section in sections:
        title = section.splitlines()[0].strip()
        modules = MODULE.findall(section)
        if not modules:
            problems.append(f'{title}: no proposed modules ("- name (~N lines): purpose").')
        for name, count in modules:
            if int(count) > LIMIT:
                problems.append(f'{title}: {name} is planned at {count} lines; split it further (limit {LIMIT}).')
        if 'Tests:' not in section:
            problems.append(f'{title}: no "Tests:" line naming the suites that prove nothing changed.')
        if 'Shared state:' not in section:
            problems.append(f'{title}: no "Shared state:" line naming what the new modules receive from the old one.')
    return problems


if __name__ == '__main__':
    found = check(sys.argv[1])
    for line in found:
        print(line)
    sys.exit(1 if found else 0)
