"""Translate a definition from English to Hungarian with the installed Argos model."""
import sys


def main():
    try:
        from argostranslate import translate
    except ImportError:
        print("Install argostranslate in the Wordle translator environment.", file=sys.stderr)
        return 1

    languages = {language.code: language for language in translate.get_installed_languages()}
    english, hungarian = languages.get("en"), languages.get("hu")
    translation = english.get_translation(hungarian) if english and hungarian else None
    if translation is None:
        print("Install the Argos English-to-Hungarian model.", file=sys.stderr)
        return 1

    definition = sys.stdin.buffer.read().decode("utf-8")
    sys.stdout.buffer.write(translation.translate(definition).encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
